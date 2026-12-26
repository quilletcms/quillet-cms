import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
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
import { localeQuerySchema } from './documents.controller'
import { EnvironmentParamGuard } from './environment-param'
import { joinKey } from './inputs'
import { PublishImpactService } from './publish-impact.service'
import {
  COULD_NOT_PUBLISH,
  COULD_NOT_UNPUBLISH,
  PublishingService,
  type PublishResult,
} from './publishing.service'
import type { PublishImpactView } from './views'

/**
 * How many documents one call may move.
 *
 * The batch is a single transaction, so its size is also how long that
 * transaction holds its locks — and a release of more than two hundred pages is
 * a migration rather than an edit, which belongs in several calls the caller can
 * watch fail one at a time.
 *
 * Exported with the two schemas below for the MCP tools that mirror these
 * routes, so a batch an assistant sends is held to the same bound, in the same
 * words, and cannot drift from it.
 */
export const MAX_DOCUMENTS = 200

/** What a `version` that is not one this API ever handed out is told. */
const BAD_VERSION = 'Name a version this API gave you.'

/** The two fields both directions take; `key` is checked against the grammar in the service. */
const targetSchema = z.object({
  key: z.string('Name the document to publish.'),
  locale: z.string().optional(),
})

const batch = <Entry extends z.ZodType>(entry: Entry) =>
  z.object({
    documents: z
      .array(entry, 'Name the documents to publish.')
      .min(1, 'Name at least one document.')
      .max(MAX_DOCUMENTS, `Publish at most ${MAX_DOCUMENTS} documents at a time.`),
  })

export const publishSchema = batch(
  targetSchema.extend({
    // The version the caller reviewed, not a choice of what to publish: a draft
    // that has moved past it is a 409 rather than a publish of content nobody
    // read. Optional, so every caller that names nothing is unchanged.
    version: z.number(BAD_VERSION).int(BAD_VERSION).positive(BAD_VERSION).optional(),
  }),
)

// Its own schema rather than the publish's: there is no version to hold a
// pointer at when the pointer is being cleared, so the field does not exist
// here and a body carrying one is not quietly honoured.
export const unpublishSchema = batch(targetSchema)

/** What a publish or an unpublish answers: one entry per document asked for. */
export type PublishResponse = { results: PublishResult[] }

/**
 * The two routes that decide what delivery serves, and the one that says what
 * they would decide.
 *
 * `POST` to a verb rather than a change to the document resource, because
 * publishing is neither a write to a document nor idempotent in the way `PUT`
 * promises: it takes a list, it moves pointers, and the same call twice is
 * deliberately a no-op the second time rather than the same write again.
 *
 * `publish-impact` is a `GET` beside them rather than a document route,
 * because what it answers is the publish's own verdict: it runs these checks
 * and it is refused for the reasons these are.
 *
 * A separate controller from the document routes for the same reason the
 * service is separate: the two that move a pointer need `content:publish`,
 * which a key can hold without ever being allowed to change a single byte of
 * content. The preview needs it too: it moves nothing, but reaching its answer
 * costs what a publish costs, and "may I preview a publish" is the same
 * question as "may I publish".
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('publishing')
export class PublishingController {
  constructor(
    private readonly publishing: PublishingService,
    private readonly impacts: PublishImpactService,
  ) {}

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
    connectedApp: true,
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
      'unless the target is in the same call. ' +
      'A template field’s placeholders are checked here as well as on save, against the ' +
      'schema that will be serving it: text saved before its field became a `template`, ' +
      'or before its `placeholders` changed, is refused at `documents.<n>.content.<path>` ' +
      'with the same sentence a save gives. A plural field’s forms are checked the same ' +
      'way, on the row being published, in its own locale. ' +
      'An entry may carry `version`, the version whose summary the caller read: it is a ' +
      'precondition rather than a choice of what to publish, and a draft that has moved ' +
      'past it is refused with 409 `conflict` naming both versions, inside the ' +
      'transaction and before any write. A caller that names no version publishes ' +
      'whatever is current, exactly as before.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: publishSchema,
    status: 200,
    response: view('PublishResponse'),
    responseDescription: 'One entry per document asked for.',
    errors: ['forbidden', 'notFound', 'conflict', 'validation'],
  })
  async publish(@Req() req: Request, @Body() body: unknown): Promise<PublishResponse> {
    const documents = parse(publishSchema, body, COULD_NOT_PUBLISH)
    return { results: await this.publishing.publish(contextOf(req), documents) }
  }

  @Post('unpublish')
  @HttpCode(200)
  // As above: the scope is the requirement, and the role is only the floor.
  @RequireRole('viewer')
  @RequireScope('content:publish')
  @ApiRoute({
    id: 'publishing.unpublish',
    connectedApp: true,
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
    body: unpublishSchema,
    status: 200,
    response: view('PublishResponse'),
    responseDescription: 'One entry per document asked for.',
    errors: ['forbidden', 'notFound', 'conflict', 'validation'],
  })
  async unpublish(@Req() req: Request, @Body() body: unknown): Promise<PublishResponse> {
    const documents = parse(unpublishSchema, body, COULD_NOT_UNPUBLISH)
    return { results: await this.publishing.unpublish(contextOf(req), documents) }
  }

  @Get('publish-impact/*key')
  // `viewer` with `content:publish` carrying the weight, exactly as the two
  // routes above: the scope is the requirement and the role is only the floor,
  // so a CI key minted to promote a release can ask what a release would do
  // without being allowed to rewrite a byte of it first.
  @RequireRole('viewer')
  // The publish's scope rather than `content:read`, because this asks the
  // publish's question. It is a read of the *answer*, but reaching that answer
  // opens a transaction and can take a document lock on a dirty rich text
  // body — the same cost, and the same authority, as the publish itself. "May
  // I preview a publish" is "may I publish".
  @RequireScope('content:publish')
  @ApiRoute({
    id: 'publishing.impact',
    connectedApp: true,
    summary: 'Preview what publishing a document would change',
    description:
      'What `publish` would do to this one document, without doing it: every check the ' +
      'publish runs is run inside a transaction that is then rolled back, so `problems` ' +
      'is exactly the 422 a publish would answer with, keyed without the `documents.N.` ' +
      'entry prefix, and empty when the publish would go through. `affects` lists the ' +
      'live documents whose *published* body inlines this key, two hops deep — the ' +
      'distance the delivery cache forgets on a publish. Publishing a translation ' +
      'reaches every reader of that locale: an inlined reference is resolved in the ' +
      'reader’s locale, so a referrer live only in the default locale is reached too, ' +
      'and each affected document is listed once under the reader’s locale. Publishing ' +
      'the default locale reaches every locale, and `fallbackLocales` names the ones ' +
      'with no live translation of their own, which are served this version whole. ' +
      'Under `publish-impact/` rather than ' +
      '`documents/{key}/impact`, for the reason `versions/` is: a suffix after a wildcard ' +
      'key is ambiguous with a legal key. Refusals that are not about the content — a ' +
      'key that names nothing, a folder a sync source owns — are answered as the publish ' +
      'answers them. Needs `content:publish`, not `content:read`: reaching the answer runs ' +
      'the publish inside a transaction and can lock a document whose rich text body the ' +
      'publish would rewrite, so asking what a publish would do carries the publish’s own ' +
      'cost and its own authority.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('PublishImpactView'),
    responseDescription: 'What the publish would change, and why it would be refused.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async impact(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<PublishImpactView> {
    return this.impacts.impact(contextOf(req), joinKey(key), locale)
  }
}

/** The batch out of the body, or a 422 under the heading the route carries. */
function parse(
  schema: typeof publishSchema | typeof unpublishSchema,
  body: unknown,
  message: string,
) {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data.documents
}
