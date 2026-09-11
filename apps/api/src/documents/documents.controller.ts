import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { contextOf } from './context'
import { DocumentsQueryService, type DocumentPage } from './documents-query.service'
import { DocumentsService } from './documents.service'
import { EnvironmentParamGuard } from './environment-param'
import { DOCUMENT_TYPES } from './folder-settings'
import { COULD_NOT_SAVE, documentBodySchema, joinKey } from './inputs'
import type { DocumentVersionView, DocumentView, ReferencesView } from './views'

const MAX_LIMIT = 500
const DEFAULT_LIMIT = 100

const listQuerySchema = z.object({
  prefix: z.string().optional(),
  locale: z.string().optional(),
  type: z.enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`).optional(),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_LIMIT : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT,
      `Ask for between 1 and ${MAX_LIMIT} documents.`,
    ),
  cursor: z.string().optional(),
})

/**
 * The one parameter every single-document route takes.
 *
 * Its value is settled by `resolveLocale` against the project rather than by a
 * schema — a locale the project does not declare is a 422, and only the project
 * knows which those are — so this describes the shape and nothing more.
 */
const localeQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'One of the project’s locales. Defaults to the project’s default.' }),
})

/**
 * The management API's content routes: read, write, delete, history.
 *
 * The key is a wildcard because it is a path — `docs/guides/intro` is one key
 * and not three segments to be walked. History lives under `/versions/*key`
 * rather than `/documents/*key/versions` for the same reason: a suffix would
 * be ambiguous with the perfectly legal key `docs/versions`.
 *
 * Reads need `content:read` and a viewer's role; writes need `content:write`
 * and an editor's. `EnvironmentParamGuard` runs last of the three, so a caller
 * who may not see the project never learns which environments it has.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('documents')
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly queries: DocumentsQueryService,
  ) {}

  @Get('documents')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.list',
    summary: 'List documents',
    description:
      'Drafts included, bodies excluded: a page of a hundred documents would ' +
      'otherwise carry a hundred bodies to draw a tree. Page with `cursor`, which is ' +
      'opaque and encodes both the key and the locale it stopped at. Folder ' +
      '`_index` documents are not content and never appear here.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: listQuerySchema,
    status: 200,
    response: view('DocumentPage'),
    responseDescription: 'One page of documents.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<DocumentPage> {
    const parsed = listQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not list the documents.')
    }
    return this.queries.list(contextOf(req), parsed.data)
  }

  /**
   * Declared before `documents/*key`, and it has to be: the wildcard would
   * otherwise swallow the suffix and read this as a request for the document
   * `…/references`. The cost of the suffix is that a document actually keyed
   * `<something>/references` cannot be read through this controller — the
   * design (§4.3) puts the route here anyway, because "where is this used" is a
   * question about a document and belongs beside it.
   */
  @Get('documents/*key/references')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.references',
    summary: 'List what references a document',
    description:
      'Every live document in the environment whose current version points at this ' +
      'key, once per place it does. This is what the dashboard’s “Used by” panel ' +
      'reads, and what makes a refused delete actionable. A key that holds nothing ' +
      'still answers: the question is about the referrers.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('ReferencesView'),
    responseDescription: 'Every place the document is referenced from, capped at 200.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async references(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<ReferencesView> {
    return this.queries.references(contextOf(req), joinKey(key), locale)
  }

  @Get('documents/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.get',
    summary: 'Read a document',
    description: 'The draft head, body included — what the dashboard edits.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: view('DocumentView'),
    responseDescription: 'The document, with its content.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async get(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    return this.queries.get(contextOf(req), joinKey(key), locale)
  }

  @Put('documents/*key')
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'documents.put',
    summary: 'Create or update a document',
    description:
      'Appends a version and moves the draft head. It never publishes: what ' +
      'delivery serves only changes when `publish` says so. Sending content equal ' +
      'to the head is a no-op rather than an empty version.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    body: documentBodySchema,
    status: 200,
    response: view('DocumentView'),
    responseDescription: 'The document as it now stands.',
    errors: ['forbidden', 'notFound', 'conflict', 'payloadTooLarge', 'validation'],
  })
  async put(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Body() body: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    const parsed = documentBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
    }
    return this.documents.upsert(contextOf(req), { ...parsed.data, key: joinKey(key), locale })
  }

  /**
   * Soft, and 204: the document stops being served, its history stays, and a
   * later write to the same key brings it back where it left off.
   */
  @Delete('documents/*key')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'documents.delete',
    summary: 'Delete a document',
    description:
      'Soft: the document stops being served, its history stays, and a later write ' +
      'to the same key brings it back where it left off. Refused with 409 `in_use` ' +
      'while live content still references the key — the references route says what.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 204,
    responseDescription: 'The document is no longer served.',
    // `inUse` rather than `conflict`: one key per status, and this route's 409
    // is either envelope — the key documents both.
    errors: ['forbidden', 'notFound', 'inUse', 'validation'],
  })
  async remove(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<void> {
    await this.documents.remove(contextOf(req), joinKey(key), locale)
  }

  @Get('versions/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.versions',
    summary: 'Read a document’s history',
    description:
      'Under `versions/` rather than `documents/{key}/versions`, because a suffix ' +
      'would be ambiguous with the perfectly legal key `docs/versions`. Newest first.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'key'],
    query: localeQuerySchema,
    status: 200,
    response: viewArray('VersionView'),
    responseDescription: 'Every version of the document, in this locale.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async versions(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentVersionView[]> {
    return this.queries.history(contextOf(req), joinKey(key), locale)
  }
}
