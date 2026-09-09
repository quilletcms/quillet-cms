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
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { contextOf } from './context'
import { DocumentsQueryService, type DocumentPage } from './documents-query.service'
import { DocumentsService } from './documents.service'
import { EnvironmentParamGuard } from './environment-param'
import { DOCUMENT_TYPES } from './folder-settings'
import { COULD_NOT_SAVE, joinKey } from './inputs'
import type { DocumentVersionView, DocumentView } from './views'

/** A tag is a URL-safe label, not a sentence: it ends up in a filter. */
const TAG = /^[a-z0-9][a-z0-9-]*$/

const MAX_LIMIT = 500
const DEFAULT_LIMIT = 100

const putDocumentSchema = z.object({
  type: z.enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`),
  // Checked against `type` in the service, where the document's existing type
  // is also known: an object body is right for one type and wrong for another,
  // which is a relationship between two fields rather than a shape.
  content: z.unknown(),
  title: z.string().trim().max(200, 'Use at most 200 characters.').nullable().optional(),
  order: z.number('Enter a whole number.').int('Enter a whole number.').optional(),
  tags: z
    .array(
      z
        .string('Use lowercase letters, numbers and hyphens.')
        .trim()
        .toLowerCase()
        .regex(TAG, 'Use lowercase letters, numbers and hyphens, starting with a letter or number.')
        .max(64, 'Use at most 64 characters.'),
    )
    .max(32, 'Use at most 32 tags.')
    // Deduplicated rather than refused: the same tag twice is a slip with an
    // obvious intent, and it changes nothing about what the document means.
    .transform((tags) => [...new Set(tags)])
    .optional(),
  // `null` is a value here, not an absence: it means "go back to inheriting
  // from the folder", which is a different instruction from saying nothing.
  searchable: z.boolean('Choose yes or no.').nullable().optional(),
  message: z.string().trim().max(500, 'Use at most 500 characters.').optional(),
})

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
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly queries: DocumentsQueryService,
  ) {}

  @Get('documents')
  @RequireRole('viewer')
  @RequireScope('content:read')
  async list(@Req() req: Request, @Query() query: unknown): Promise<DocumentPage> {
    const parsed = listQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not list the documents.')
    }
    return this.queries.list(contextOf(req), parsed.data)
  }

  @Get('documents/*key')
  @RequireRole('viewer')
  @RequireScope('content:read')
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
  async put(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Body() body: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentView> {
    const parsed = putDocumentSchema.safeParse(body)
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
  async versions(
    @Req() req: Request,
    @Param('key') key: unknown,
    @Query('locale') locale?: string,
  ): Promise<DocumentVersionView[]> {
    return this.queries.history(contextOf(req), joinKey(key), locale)
  }
}
