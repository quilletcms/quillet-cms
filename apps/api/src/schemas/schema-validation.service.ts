import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, Types } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { FoldersService } from '../documents/folders.service'
import { attributeFallbacks, deepMergeWithFallbacks } from '../documents/merge'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { effectiveSchemaOf } from '../documents/views'
import { brokenSchema, publishSchemaFirst, SCHEMAS_PREFIX, schemaNameOf } from './schema-key'
import { SchemasService, type SchemaMode } from './schemas.service'
import { validateBody } from './validate'
import type { SchemasView, ValidateResponse, ValidateResult } from './views'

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

/** A version pointer as a row carries it: set, cleared, or never written. */
type IdOrNull = Types.ObjectId | null

/** The fields of a document row these actions read, and nothing else. */
type Candidate = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
  currentVersionId?: IdOrNull
  publishedVersionId?: IdOrNull
}

/** One scanned row, with the binding resolved once for both callers. */
type Bound = Candidate & { effectiveSchema: string | null }

/** A version's number from the map the listing loaded, or `null` for no pointer. */
function numberOf(numbers: Map<string, number>, id: IdOrNull | undefined): number | null {
  return id ? (numbers.get(String(id)) ?? null) : null
}

/**
 * The two read-only questions a schema answers about the documents under it:
 * how many there are, and which of them it no longer describes.
 *
 * One service because both are the *same* bounded scan — "which documents is
 * this schema in force for" — asked once for one name and once for every name.
 * Two implementations of that would eventually disagree about whether a
 * folder-inherited binding counts, which is the only interesting part of it.
 *
 * Reads, and only reads. Changing a schema deliberately does not retro-check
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
    const defaultLocale = ctx.project.defaultLocale
    const bases = await this.basesOf(
      ctx,
      [...new Set(bound.filter((row) => row.locale !== defaultLocale).map((row) => row.key))],
      mode,
    )

    const results: ValidateResult[] = []
    for (const document of bound) {
      const versionId =
        mode === 'published' ? document.publishedVersionId : document.currentVersionId
      // Nothing live to check: a draft nobody has published is not something
      // `published` mode has an opinion about.
      if (!versionId) continue
      const content = contents.get(String(versionId))
      // The body a reader would be served, exactly as a save and a publish
      // measure it (§4.9): the default locale's own, and any other locale's
      // merged over it.
      const merged =
        document.locale === defaultLocale
          ? null
          : deepMergeWithFallbacks(bases.get(document.key), content)
      const fields = validateBody(compiled.validate, merged ? merged.merged : content)
      results.push({
        key: document.key,
        locale: document.locale,
        valid: fields === null,
        // Worded exactly as a save and a publish would word it, for the reason
        // this action exists: a translation listed as broken for a field it
        // does not hold should say which locale to go and fix.
        fields: fields
          ? attributeFallbacks(fields, content, merged?.fallbacks ?? null, defaultLocale)
          : {},
      })
    }
    return { results }
  }

  /**
   * The default locale's body for each key, in the mode being reported on.
   *
   * The same resolution a save and a publish use, because this action exists to
   * tell an author what those two would say: a report that measured a
   * translation on its own would list every translation of every document as
   * broken the moment a schema gained a required field.
   */
  private async basesOf(
    ctx: ContentContext,
    keys: string[],
    mode: SchemaMode,
  ): Promise<Map<string, unknown>> {
    if (keys.length === 0) return new Map()

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        type: 'json',
        key: { $in: keys },
        locale: ctx.project.defaultLocale,
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .lean<{ key: string; currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }[]>()
      .exec()

    const idOf = (row: { currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }) =>
      mode === 'published' ? row.publishedVersionId : row.currentVersionId
    const ids = rows.map(idOf).filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ content: 1 })
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

    const bases = new Map<string, unknown>()
    for (const row of rows) {
      const id = idOf(row)
      if (id) bases.set(row.key, contentById.get(String(id)))
    }
    return bases
  }

  /**
   * Every schema of the environment, in name order, with its two version
   * numbers and how many documents it is in force for.
   *
   * The counts come from the same bounded scan the validate action uses, and
   * for the same reason: a folder-inherited binding lives in an `_index` body
   * rather than on the row, so it cannot be expressed as a `countDocuments`
   * query. An environment with more json documents than the bound under-reports
   * the counts — which is the honest trade for a listing that must not become a
   * full table walk.
   */
  async list(ctx: ContentContext): Promise<SchemasView> {
    const names = [...(await this.schemas.namesIn(ctx))].sort()
    if (names.length === 0) return { items: [] }

    const [versions, documents] = await Promise.all([
      this.versionNumbersOf(ctx, names),
      this.countBySchema(ctx),
    ])
    return {
      items: names.map((name) => ({
        name,
        ...(versions.get(name) ?? { version: null, publishedVersion: null }),
        documents: documents.get(name) ?? 0,
      })),
    }
  }

  /**
   * The current and published version *numbers* of each named schema.
   *
   * Two queries for the whole list rather than two per schema: the pointers
   * live on the document row and the numbers on the versions they point at, and
   * a listing of forty schemas would otherwise be eighty round trips.
   */
  private async versionNumbersOf(
    ctx: ContentContext,
    names: string[],
  ): Promise<Map<string, { version: number | null; publishedVersion: number | null }>> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: { $in: names.map((name) => SCHEMAS_PREFIX + name) },
        // A schema lives in the default locale and nowhere else (§2.1).
        locale: ctx.project.defaultLocale,
        deletedAt: null,
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .lean<{ key: string; currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }[]>()
      .exec()

    const ids = rows
      .flatMap((row) => [row.currentVersionId, row.publishedVersionId])
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const numbers = new Map<string, number>()
    if (ids.length > 0) {
      const found = await this.versions
        .find({ _id: { $in: ids } })
        .select({ number: 1 })
        .lean<{ _id: Types.ObjectId; number: number }[]>()
        .exec()
      for (const version of found) numbers.set(String(version._id), version.number)
    }

    const byName = new Map<string, { version: number | null; publishedVersion: number | null }>()
    for (const row of rows) {
      const name = schemaNameOf(row.key)
      if (name === null) continue
      byName.set(name, {
        version: numberOf(numbers, row.currentVersionId),
        publishedVersion: numberOf(numbers, row.publishedVersionId),
      })
    }
    return byName
  }

  /** How many documents each schema is in force for, over the bounded scan. */
  private async countBySchema(ctx: ContentContext): Promise<Map<string, number>> {
    const counts = new Map<string, number>()
    for (const { effectiveSchema } of await this.scan(ctx)) {
      if (effectiveSchema === null) continue
      counts.set(effectiveSchema, (counts.get(effectiveSchema) ?? 0) + 1)
    }
    return counts
  }

  /** The documents whose effective schema is `name`, in key order. */
  private async boundTo(ctx: ContentContext, name: string): Promise<Candidate[]> {
    const bound: Candidate[] = []
    for (const row of await this.scan(ctx)) {
      if (bound.length >= MAX_VALIDATED) break
      if (row.effectiveSchema === name) bound.push(row)
    }
    return bound
  }

  /**
   * The bounded scan itself: the environment's json documents in key order,
   * each with the schema actually in force for it.
   *
   * One implementation for both callers. A binding that is inherited from a
   * folder cannot be filtered in the database, so the alternative to a scan is
   * an index on a value that lives in another document's body — and the
   * alternative to sharing it is two answers to "does an inherited binding
   * count" that drift the first time either is touched.
   */
  private async scan(ctx: ContentContext): Promise<Bound[]> {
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

    return rows.map((row) => ({
      ...row,
      effectiveSchema: effectiveSchemaOf(
        { type: row.type, schemaName: row.schemaName ?? null },
        settings.get(row.key)?.defaultSchema ?? null,
      ).effectiveSchema,
    }))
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
