import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { contextOf } from './context'
import { EnvironmentParamGuard } from './environment-param'
import {
  COULD_NOT_PUBLISH,
  COULD_NOT_UNPUBLISH,
  PublishingService,
  type PublishResult,
} from './publishing.service'

/**
 * How many documents one call may move.
 *
 * The batch is a single transaction, so its size is also how long that
 * transaction holds its locks — and a release of more than two hundred pages is
 * a migration rather than an edit, which belongs in several calls the caller can
 * watch fail one at a time.
 */
const MAX_DOCUMENTS = 200

const publishSchema = z.object({
  documents: z
    .array(
      z.object({
        // Checked against the key grammar in the service, which is also where
        // a key arriving from any other route is checked.
        key: z.string('Name the document to publish.'),
        locale: z.string().optional(),
      }),
      'Name the documents to publish.',
    )
    .min(1, 'Name at least one document.')
    .max(MAX_DOCUMENTS, `Publish at most ${MAX_DOCUMENTS} documents at a time.`),
})

/** What a publish or an unpublish answers: one entry per document asked for. */
export type PublishResponse = { results: PublishResult[] }

/**
 * The two routes that decide what delivery serves.
 *
 * `POST` to a verb rather than a change to the document resource, because
 * publishing is neither a write to a document nor idempotent in the way `PUT`
 * promises: it takes a list, it moves pointers, and the same call twice is
 * deliberately a no-op the second time rather than the same write again.
 *
 * A separate controller from the document routes for the same reason the
 * service is separate: these need `content:publish`, which a key can hold
 * without ever being allowed to change a single byte of content.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('publishing')
export class PublishingController {
  constructor(private readonly publishing: PublishingService) {}

  @Post('publish')
  // 200 rather than Nest's default 201 for a `POST`: nothing was created, and
  // the body describes documents that already existed.
  @HttpCode(200)
  // `viewer` rather than `editor`, with `content:publish` carrying the weight:
  // a CI key minted to do nothing but promote a release holds that scope and
  // nothing else, and `editor` is a key's word for `content:write` — a role
  // check would make "may publish" imply "may rewrite the content first".
  // Nobody is admitted by the change: a person still needs `editor`, because
  // `SCOPE_MIN_ROLE['content:publish']` says so.
  @RequireRole('viewer')
  @RequireScope('content:publish')
  @ApiRoute({
    id: 'publishing.publish',
    summary: 'Publish documents',
    description:
      'Moves the pointer delivery reads, for up to 200 documents in one ' +
      'transaction, at one instant — so "what was live at T" has a single answer ' +
      'for the whole set. Needs `content:publish`, which a key can hold without ' +
      'ever being allowed to change a byte of content. 200 rather than 201: nothing ' +
      'was created. ' +
      'A document named twice is one target: the response carries one entry per ' +
      'distinct `key`+`locale`, so it can be shorter than the request. Bad input is ' +
      'reported two ways on purpose — a bad key is a 422 keyed by `key` when the ' +
      'grammar rejects it and by the key itself (`landing/typo`) when it names ' +
      'nothing, while a body a schema refuses is keyed by the entry that sent it ' +
      '(`documents.3.content.title`), because that one is about a position in the batch. ' +
      'A document whose current version has gone missing is refused with a 500 rather ' +
      'than published as an empty page: that is corruption, and the key is named in the log. ' +
      'A translation is measured against its resolved body — this locale’s fields over ' +
      'the default locale’s *published* ones — so publishing a translation over an ' +
      'unpublished default locale is refused rather than serving a hole. Publishing the ' +
      'pair in one call is one decision and is accepted. The check is one-directional: ' +
      'only the documents of the batch are measured, so publishing a change to the default ' +
      'locale alone is not re-checked against the translations already live that inherit ' +
      'from it. ' +
      'A rich text field is sanitised here as well as on save, against the schema that ' +
      'will be serving it: a field that became `richtext` after a body was stored has ' +
      'never met the sanitiser, so the version being published is rewritten and re-hashed ' +
      'before it goes live — and its `preview` re-derived from the rewritten body, so no ' +
      'listing labels a row out of markup the stored version no longer holds. Sanitising ' +
      'is idempotent, so a body that is already clean is ' +
      'left exactly as it is. A link’s `ref` is checked here too, for the same liveness a ' +
      'typed reference is: publishing a document whose link points at a draft is refused ' +
      'unless the target is in the same call.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: publishSchema,
    status: 200,
    response: view('PublishResponse'),
    responseDescription: 'One entry per document asked for.',
    errors: ['forbidden', 'notFound', 'conflict', 'validation'],
  })
  async publish(@Req() req: Request, @Body() body: unknown): Promise<PublishResponse> {
    const documents = parse(body, COULD_NOT_PUBLISH)
    return { results: await this.publishing.publish(contextOf(req), documents) }
  }

  @Post('unpublish')
  @HttpCode(200)
  // As above: the scope is the requirement, and the role is only the floor.
  @RequireRole('viewer')
  @RequireScope('content:publish')
  @ApiRoute({
    id: 'publishing.unpublish',
    summary: 'Unpublish documents',
    description:
      'Clears the pointer, so delivery stops serving these documents. The content ' +
      'and its history are untouched, and publishing again restores them. ' +
      'A document named twice is one target: the response carries one entry per ' +
      'distinct `key`+`locale`, so it can be shorter than the request. Bad input is ' +
      'reported two ways on purpose — a bad key is a 422 keyed by `key` when the ' +
      'grammar rejects it and by the key itself (`landing/typo`) when it names ' +
      'nothing, while a body a schema refuses is keyed by the entry that sent it ' +
      '(`documents.3.content.title`), because that one is about a position in the batch. ' +
      'Nothing is measured on the way down: unpublishing a default locale can take the ' +
      'base out from under translations that stay live and inherit from it, and those ' +
      'will serve a hole where the fallback was. Unpublish the locales of a page ' +
      'together when that matters.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: publishSchema,
    status: 200,
    response: view('PublishResponse'),
    responseDescription: 'One entry per document asked for.',
    errors: ['forbidden', 'notFound', 'conflict', 'validation'],
  })
  async unpublish(@Req() req: Request, @Body() body: unknown): Promise<PublishResponse> {
    const documents = parse(body, COULD_NOT_UNPUBLISH)
    return { results: await this.publishing.unpublish(contextOf(req), documents) }
  }
}

/** The batch out of the body, or a 422 under the heading the route carries. */
function parse(body: unknown, message: string) {
  const parsed = publishSchema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data.documents
}
