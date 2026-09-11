import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, Types } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { FoldersService } from '../documents/folders.service'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { effectiveSchemaOf } from '../documents/views'
import { brokenSchema, publishSchemaFirst } from './schema-key'
import { SchemasService, type SchemaMode } from './schemas.service'
import { validateBody } from './validate'
import type { ValidateResponse, ValidateResult } from './views'

/** The heading on every 422 the validate action raises. */
export const COULD_NOT_VALIDATE = 'Could not validate the documents.'

/** What a name this environment has no schema for is told. */
export const NO_SUCH_SCHEMA = 'No such schema.'

/**
 * How many documents one report may name.
 *
 * The dashboard's "Validate all" is a diagnosis, not a migration: five hundred
 * failing documents is already a decision somebody has to make about the schema
 * rather than a list they will work through.
 */
export const MAX_VALIDATED = 500

/**
 * How many documents the scan behind it may read.
 *
 * A folder-inherited binding cannot be expressed as a query — `defaultSchema`
 * lives in an `_index` body, and the nearest ancestor that names one wins — so
 * the inherited half of the answer is a scan that resolves each key's folder
 * settings and keeps what matches. This bounds what one report costs; it is
 * four times the number of documents it could ever name.
 */
const MAX_SCANNED = 4 * MAX_VALIDATED

/** The fields of a document row this action reads, and nothing else. */
type Candidate = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
}

/**
 * The "Validate all" action behind a schema: every document the schema is in
 * force for, checked and reported.
 *
 * A read, and only a read. Changing a schema deliberately does not retro-check
 * the documents under it (§3.1) — a save is the only thing that refuses a body
 * — so this is how an author finds out what their change would cost before
 * anybody tries to publish it.
 *
 * It lives in `schemas/` and is registered by `DocumentsModule`: the binding it
 * has to resolve is a folder's, and `FoldersService` is on the other side of
 * the one-way import between the two modules.
 */
@Injectable()
export class SchemaValidationService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
  ) {}

  async validateAll(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
  ): Promise<ValidateResponse> {
    const compiled = await this.schemas.compiled(ctx, name, mode)
    if (!compiled) {
      // Two different absences: a schema that exists as a draft has simply not
      // been published, which is something the caller can act on; a name this
      // environment has never held is the route addressing nothing.
      if (mode === 'published' && (await this.schemas.schemaOf(ctx, name, 'current'))) {
        throw new FieldValidationException({ schema: publishSchemaFirst(name) }, COULD_NOT_VALIDATE)
      }
      throw new NotFoundException(NO_SUCH_SCHEMA)
    }
    if (!compiled.ok) {
      throw new FieldValidationException({ schema: brokenSchema(name) }, COULD_NOT_VALIDATE)
    }

    const bound = await this.boundTo(ctx, name)
    const contents = await this.contentsOf(bound, mode)

    const results: ValidateResult[] = []
    for (const document of bound) {
      const versionId =
        mode === 'published' ? document.publishedVersionId : document.currentVersionId
      // Nothing live to check: a draft nobody has published is not something
      // `published` mode has an opinion about.
      if (!versionId) continue
      const fields = validateBody(compiled.validate, contents.get(String(versionId)))
      results.push({
        key: document.key,
        locale: document.locale,
        valid: fields === null,
        fields: fields ?? {},
      })
    }
    return { results }
  }

  /** The documents whose effective schema is `name`, in key order. */
  private async boundTo(ctx: ContentContext, name: string): Promise<Candidate[]> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        // Only a json document has a body a schema could describe.
        type: 'json',
      })
      .sort({ key: 1, locale: 1 })
      .limit(MAX_SCANNED)
      .select({
        key: 1,
        locale: 1,
        type: 1,
        schemaName: 1,
        currentVersionId: 1,
        publishedVersionId: 1,
      })
      .lean<Candidate[]>()
      .exec()

    // The *current* folder settings whichever mode was asked for, exactly as
    // publishing reads them: `effectiveSchema` is what the dashboard shows
    // beside a document and what its last save was measured against, so it is
    // also what "which documents does this schema describe" has to mean. Only
    // the version of the schema, and of each body, follows the mode.
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
    )

    const bound: Candidate[] = []
    for (const row of rows) {
      if (bound.length >= MAX_VALIDATED) break
      const { effectiveSchema } = effectiveSchemaOf(
        { type: row.type, schemaName: row.schemaName ?? null },
        settings.get(row.key)?.defaultSchema ?? null,
      )
      if (effectiveSchema === name) bound.push(row)
    }
    return bound
  }

  /** Their bodies, in one query, by version id. */
  private async contentsOf(bound: Candidate[], mode: SchemaMode): Promise<Map<string, unknown>> {
    const ids = bound
      .map((document) =>
        mode === 'published' ? document.publishedVersionId : document.currentVersionId,
      )
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    if (ids.length === 0) return new Map()

    const versions = await this.versions
      .find({ _id: { $in: ids } })
      .select({ content: 1 })
      .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
      .exec()
    return new Map(versions.map((version) => [String(version._id), version.content]))
  }
}
