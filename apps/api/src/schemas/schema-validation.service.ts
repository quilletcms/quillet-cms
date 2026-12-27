import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, Types } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { defaultLocaleBodies, hasLiveBase, mergedBody, type LocaleBases } from '../documents/bases'
import { scopeOf, type ContentContext } from '../documents/context'
import { FoldersService } from '../documents/folders.service'
import { attributeFallbacks } from '../documents/merge'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { boundTo, type BoundDeps, type BoundRow } from '../documents/bound'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { embedGraphOf } from './composition'
import { brokenSchema, publishSchemaFirst, SCHEMAS_PREFIX, schemaNameOf } from './schema-key'
import { newSchemaBatchCache, SchemasService, type SchemaMode } from './schemas.service'
import { isPageSchema } from './pages'
import { isSingletonSchema } from './singletons'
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

/** A version pointer as a row carries it: set, cleared, or never written. */
type IdOrNull = Types.ObjectId | null

/** What the listing reads off a schema's own document row. */
type SchemaRowFacts = {
  version: number | null
  publishedVersion: number | null
  title: string | null
}

/**
 * A schema body's root `title`, or `null`.
 *
 * The root's own, never an inner one: `json-schema-to-typescript` names an
 * interface from the root `title` and the generator strips the inner ones
 * (§2.1), so the root is the only one that names the component.
 */
function rootTitleOf(body: Record<string, unknown> | undefined): string | null {
  const title = body?.title
  return typeof title === 'string' && title !== '' ? title : null
}

/**
 * How many fields the component declares at its root.
 *
 * A count rather than the names: the library row says "4 fields", and a page
 * of forty components has no use for forty property lists.
 */
function fieldCountOf(body: Record<string, unknown> | undefined): number {
  const properties = body?.properties
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) return 0
  return Object.keys(properties).length
}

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

    const bound = await this.instancesOf(ctx, name)
    const contents = await this.contentsOf(bound, mode)
    const defaultLocale = ctx.project.defaultLocale
    const bases = await this.basesOf(
      ctx,
      [...new Set(bound.filter((row) => row.locale !== defaultLocale).map((row) => row.key))],
      mode,
    )

    // One read for the whole report: every row in it is bound to `name`, so
    // the shared and whole paths and the widget rules are the same for all of
    // them (§5), and all are projections of one descent the cache keeps.
    const cache = newSchemaBatchCache()
    const shared = await this.schemas.sharedPaths(scopeOf(ctx), name, mode, { cache })
    const whole = await this.schemas.wholePaths(scopeOf(ctx), name, mode, { cache })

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
      const served =
        document.locale === defaultLocale
          ? { body: content, fallbacks: null }
          : mergedBody(
              hasLiveBase(bases, document.key),
              bases.get(document.key)?.content,
              content,
              shared,
              whole,
            )
      // ajv's answer over the widgets', at a path both speak to, exactly as a
      // save and a publish merge them.
      const found = {
        ...(await this.schemas.checkWidgets(
          ctx,
          name,
          mode,
          { merged: served.body, stored: content, locale: document.locale },
          { cache },
        )),
        ...validateBody(compiled.validate, served.body),
      }
      const fields = Object.keys(found).length > 0 ? found : null
      results.push({
        key: document.key,
        locale: document.locale,
        valid: fields === null,
        // Worded exactly as a save and a publish would word it, for the reason
        // this action exists: a translation listed as broken for a field it
        // does not hold should say which locale to go and fix.
        fields: fields ? attributeFallbacks(fields, content, served.fallbacks, defaultLocale) : {},
        // The label derived on this row's last save (§8.3), read rather than
        // recomputed: this action writes nothing, and the Instances sheet it
        // doubles as names each row the way every other listing does.
        preview: document.preview ?? null,
      })
    }
    return { results }
  }

  /**
   * The default locale's body for each key, in the mode being reported on.
   *
   * Literally the same reader a save and a publish use, because this action
   * exists to tell an author what those two would say: a report that measured a
   * translation on its own would list every translation of every document as
   * broken the moment a schema gained a required field. `SchemaMode` and
   * `BasePointer` are the same two words for the same two pointers.
   */
  private async basesOf(
    ctx: ContentContext,
    keys: string[],
    mode: SchemaMode,
  ): Promise<LocaleBases> {
    return defaultLocaleBodies(
      { documents: this.documents, versions: this.versions },
      ctx,
      keys,
      mode,
    )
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

    const [rows, documents, bodies] = await Promise.all([
      this.versionNumbersOf(ctx, names),
      this.countBySchema(ctx),
      // One read for every body, because three of the four fields below are
      // facts about the body and a read per name would be a fan-out on the
      // page the dashboard opens with.
      this.schemas.bodiesIn(scopeOf(ctx), 'current'),
    ])
    const graph = embedGraphOf(bodies)

    return {
      items: names.map((name) => {
        const row = rows.get(name)
        const body = bodies.get(name)
        return {
          name,
          version: row?.version ?? null,
          publishedVersion: row?.publishedVersion ?? null,
          documents: documents.get(name) ?? 0,
          // The body's own title first: it is what the file says, and the
          // builder copies it onto the document's metadata on every save — so
          // a document title that disagrees is one a code-first push wrote.
          title: rootTitleOf(body) ?? row?.title ?? null,
          fields: fieldCountOf(body),
          // Sorted, because this is a label ("Embeds cta, link") and a
          // courtesy check before a delete. Already one edge per target —
          // `embedGraphOf` keeps the first path that names each — so a
          // component embedded at two paths is one entry here without a second
          // pass to make it so.
          embeds: (graph.get(name) ?? []).map((edge) => edge.name).sort(),
          singleton: isSingletonSchema(body),
          page: isPageSchema(body),
        }
      }),
    }
  }

  /**
   * The current and published version *numbers* of each named schema, and the
   * `title` on its row.
   *
   * Two queries for the whole list rather than two per schema: the pointers
   * live on the document row and the numbers on the versions they point at, and
   * a listing of forty schemas would otherwise be eighty round trips.
   */
  private async versionNumbersOf(
    ctx: ContentContext,
    names: string[],
  ): Promise<Map<string, SchemaRowFacts>> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: { $in: names.map((name) => SCHEMAS_PREFIX + name) },
        // A schema lives in the default locale and nowhere else (§2.1).
        locale: ctx.project.defaultLocale,
        deletedAt: null,
      })
      // `title` rides along rather than costing a query of its own: it is the
      // listing's fallback for a body that carries no root `title`, and these
      // are the very rows it lives on.
      .select({ key: 1, title: 1, currentVersionId: 1, publishedVersionId: 1 })
      .lean<
        {
          key: string
          title?: string | null
          currentVersionId?: IdOrNull
          publishedVersionId?: IdOrNull
        }[]
      >()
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

    const byName = new Map<string, SchemaRowFacts>()
    for (const row of rows) {
      const name = schemaNameOf(row.key)
      if (name === null) continue
      byName.set(name, {
        version: numberOf(numbers, row.currentVersionId),
        publishedVersion: numberOf(numbers, row.publishedVersionId),
        title: row.title ?? null,
      })
    }
    return byName
  }

  /** How many documents each schema is in force for, over the bounded scan. */
  private async countBySchema(ctx: ContentContext): Promise<Map<string, number>> {
    const counts = new Map<string, number>()
    for (const { effectiveSchema } of await boundTo(this.scanDeps, null, ctx)) {
      if (effectiveSchema === null) continue
      counts.set(effectiveSchema, (counts.get(effectiveSchema) ?? 0) + 1)
    }
    return counts
  }

  /**
   * The documents whose effective schema is `name`, in key order, capped at
   * what one report may name.
   *
   * The cap is this action's rather than the scan's: `MAX_SCANNED` bounds what
   * the read costs and `MAX_VALIDATED` bounds what a person is asked to read.
   */
  private async instancesOf(ctx: ContentContext, name: string): Promise<BoundRow[]> {
    return (await boundTo(this.scanDeps, null, ctx, [name])).slice(0, MAX_VALIDATED)
  }

  /** What the shared scan needs, in the one place this service assembles it. */
  private get scanDeps(): BoundDeps {
    return { documents: this.documents, folders: this.folders }
  }

  /** Their bodies, in one query, by version id. */
  private async contentsOf(bound: BoundRow[], mode: SchemaMode): Promise<Map<string, unknown>> {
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
