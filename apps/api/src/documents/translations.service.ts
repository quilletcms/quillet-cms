import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import { newSchemaBatchCache, SchemasService } from '../schemas/schemas.service'
import { defaultLocaleBodies, hasLiveBase, mergedBody, type LocaleBases } from './bases'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { NO_SUCH_DOCUMENT, parseRequestKey, resolveLocale } from './inputs'
import { isLakeKey } from './lake-key'
import { NO_SHARED_PATHS, NO_WHOLE_PATHS, type SharedPaths, type WholePaths } from './merge'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument, type TranslationReview } from './schemas/document.schema'
import { reviewVerdict } from './translations-review'
import {
  effectiveSchemaOf,
  NO_KEY_BINDING,
  type TranslationsView,
  type TranslationStatus,
} from './views'

export const TRANSLATION_STATES = ['source', 'missing', 'partial', 'translated'] as const

export const COULD_NOT_LIST_TRANSLATIONS = 'Could not list the translations.'

/** The heading on every 422 the review route raises. */
export const COULD_NOT_REVIEW = 'Could not record the review.'

/** Why a review of the default locale is refused: it is the thing reviewed against. */
export const SOURCE_NOT_REVIEWED = 'The source locale is not reviewed; translations are.'

/**
 * The two 409s, one sentence each.
 *
 * A review is a claim about two version numbers, so a save landing between the
 * read the editor looked at and the review they pressed makes the claim false
 * — and which of the two moved is what decides where they have to look. The
 * source's sentence wins when both moved: the source is what the translation
 * is measured against, so it is the one to read first.
 */
export const SOURCE_MOVED = 'The source changed while you were reviewing. Refresh and look again.'
export const TRANSLATION_MOVED =
  'This translation changed while you were reviewing. Refresh and look again.'

/** What a review says it was taken against, already validated by the controller. */
export type ReviewInput = { sourceVersion: number; version: number }

/**
 * One document row, as every step below reads it.
 *
 * `updatedAt` and `title` are here for the work queue rather than for the
 * translations view: a queue row has to be labelled and dated on screen, and
 * they come off the query the states are computed from rather than a second
 * one.
 */
export type TranslationRow = {
  key: string
  locale: string
  type: string
  title?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
  review?: TranslationReview | null
  updatedAt?: Date
}

type VersionRow = { _id: Types.ObjectId; number: number; content?: unknown }

/** The versions behind a batch of rows' pointers, read once for all of them. */
export type Versions = {
  numberOf: (id: Types.ObjectId | null | undefined) => number | null
  contentOf: (id: Types.ObjectId | null | undefined) => unknown
}

/**
 * What each key is measured against: the component in force for it, the
 * paths that component shares across locales, and the paths it falls back
 * whole at.
 *
 * One object because they are decided together — the shared and whole paths
 * are the schema's — and computing them apart would be two readers of the
 * binding rule.
 */
export type KeySchemas = {
  /** The component in force for the key, or null. This is the queue's "content type". */
  effectiveSchema: Map<string, string | null>
  /** Only for keys with a live default-locale row: there is no merge without one. */
  shared: Map<string, SharedPaths>
  /** The same keys' plural paths, which fall back whole rather than form by form. */
  whole: Map<string, WholePaths>
}

/**
 * How complete each locale of a key is (feature review F3).
 *
 * Measured on drafts, with the merge a save already runs: the editor's
 * inherited-fields panel answers the same question for the one locale on
 * screen, and this is that answer for every locale at once, so the two cannot
 * disagree about what "inherited" means. Delivery's `_meta.fallbacks` is the
 * published-side twin and is deliberately not what this reads — a translator
 * wants to know what is still missing *before* it goes live.
 */
@Injectable()
export class TranslationsService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
  ) {}

  /**
   * Every project locale of one key: the one-key case of the batched steps
   * below, so the panel and the work queue cannot disagree about any of it.
   */
  async translations(ctx: ContentContext, key: string): Promise<TranslationsView> {
    const parsed = parseRequestKey(key, COULD_NOT_LIST_TRANSLATIONS)
    // A data lake exists only in the default locale: it has no translations to
    // measure, so asking for them is asking about a document that is not there.
    if (isLakeKey(parsed.key)) throw new NotFoundException(NO_SUCH_DOCUMENT)
    const keys = [parsed.key]

    const rows = await this.rowsFor(ctx, keys)
    if (rows.length === 0) throw new NotFoundException(NO_SUCH_DOCUMENT)

    const [versions, bases] = await Promise.all([this.versionsFor(rows), this.basesFor(ctx, keys)])
    const schemas = await this.schemasForKeys(ctx, keys, rows, bases)
    const states = this.statesFor(ctx, keys, rows, versions, bases, schemas)

    return {
      key: parsed.key,
      defaultLocale: ctx.project.defaultLocale,
      locales: states.get(parsed.key) ?? [],
    }
  }

  /** Every live row of every key given, in one query. */
  async rowsFor(ctx: ContentContext, keys: string[]): Promise<TranslationRow[]> {
    if (keys.length === 0) return []
    return this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: { $in: [...new Set(keys)] },
        deletedAt: null,
      })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        currentVersionId: 1,
        publishedVersionId: 1,
        review: 1,
        updatedAt: 1,
      })
      .lean<TranslationRow[]>()
      .exec()
  }

  /** Both pointers of every row in one `$in`, numbers and bodies together. */
  async versionsFor(rows: readonly TranslationRow[]): Promise<Versions> {
    return this.versionsById(rows.flatMap((row) => [row.currentVersionId, row.publishedVersionId]))
  }

  /**
   * Only the published pointer of every row, in one `$in` — for a reader that
   * shows what is live and nothing else, so a draft body it would never look at
   * is not loaded with it. No query at all when no row has one.
   */
  async publishedVersionsFor(rows: readonly TranslationRow[]): Promise<Versions> {
    return this.versionsById(rows.map((row) => row.publishedVersionId))
  }

  private async versionsById(
    pointers: readonly (Types.ObjectId | null | undefined)[],
  ): Promise<Versions> {
    const ids = pointers.filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, content: 1 })
          .lean<VersionRow[]>()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))
    return {
      numberOf: (id) => (id ? (byId.get(String(id))?.number ?? null) : null),
      contentOf: (id) => (id ? byId.get(String(id))?.content : undefined),
    }
  }

  /**
   * The default locale's body *and* the key's binding, from the one reader a
   * save and a publish resolve a translation with: the row is read without a
   * `deletedAt` clause there, because a soft-deleted row no longer has a body
   * to merge over but is still where the key's binding is written down
   * (`defaultLocaleBindings`). Deriving either half from the live-only query
   * above would be a second reader of that rule, and the second reader is how
   * this has gone wrong before.
   */
  async basesFor(ctx: ContentContext, keys: string[]): Promise<LocaleBases> {
    return defaultLocaleBodies(
      { documents: this.documents, versions: this.versions },
      ctx,
      keys,
      'current',
    )
  }

  /**
   * The component in force for each key, the paths it shares across locales
   * and the paths it falls back whole at.
   *
   * One `effectiveSettingsFor` for every key at once, then one descent per
   * *distinct* schema name through a batch cache — so a folder of two hundred
   * pages bound to one component reads that component once rather than two
   * hundred times.
   */
  async schemasForKeys(
    ctx: ContentContext,
    keys: string[],
    rows: readonly TranslationRow[],
    bases: LocaleBases,
  ): Promise<KeySchemas> {
    const effectiveSchema = new Map<string, string | null>()
    const shared = new Map<string, SharedPaths>()
    const whole = new Map<string, WholePaths>()
    if (keys.length === 0) return { effectiveSchema, shared, whole }

    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      keys,
      ctx.project.defaultLocale,
    )
    // The locales of a key share a type, so any row of it answers — and the
    // type is what decides whether a folder default binds at all.
    const typeOf = new Map<string, string>()
    for (const row of rows) {
      if (row.locale === ctx.project.defaultLocale || !typeOf.has(row.key)) {
        typeOf.set(row.key, row.type)
      }
    }

    for (const key of new Set(keys)) {
      // The document half says nothing of its own on purpose: what is being
      // resolved is the *key's* schema, and the key's binding is the only place
      // that is written down. Repeating it on both arguments would be one rule
      // with two readers again.
      const binding = effectiveSchemaOf(
        { key, type: typeOf.get(key) ?? 'json', schemaName: null, boundSchema: null },
        settings.get(key)?.defaultSchema ?? null,
        bases.get(key)?.binding ?? NO_KEY_BINDING,
      )
      effectiveSchema.set(key, binding.effectiveSchema)
    }

    // One cache for the request: without it every key bound to the same
    // component would descend that component's whole `$ref` graph again.
    const cache = newSchemaBatchCache()
    const names = new Set(
      [...new Set(keys)]
        // No live base is no merge at all (`mergedBody`), so there is nothing
        // for a shared path to be kept out of.
        .filter((key) => hasLiveBase(bases, key))
        .map((key) => effectiveSchema.get(key) ?? null)
        .filter((name): name is string => name !== null),
    )
    const paths = new Map<string, { shared: SharedPaths; whole: WholePaths }>()
    for (const name of names) {
      paths.set(name, {
        shared: await this.schemas.sharedPaths(scopeOf(ctx), name, 'current', { cache }),
        whole: await this.schemas.wholePaths(scopeOf(ctx), name, 'current', { cache }),
      })
    }
    for (const key of new Set(keys)) {
      const name = hasLiveBase(bases, key) ? effectiveSchema.get(key) : null
      const found = name ? paths.get(name) : undefined
      shared.set(key, found?.shared ?? NO_SHARED_PATHS)
      whole.set(key, found?.whole ?? NO_WHOLE_PATHS)
    }
    return { effectiveSchema, shared, whole }
  }

  /**
   * How complete and how fresh each locale of each key is.
   *
   * The whole of the per-key computation, over a batch: the translations view
   * is the one-key case of it and the work queue is the many-key case, so the
   * panel an editor opens and the list that sent them there are the same
   * answer.
   */
  statesFor(
    ctx: ContentContext,
    keys: string[],
    rows: readonly TranslationRow[],
    versions: Versions,
    bases: LocaleBases,
    schemas: KeySchemas,
  ): Map<string, TranslationStatus[]> {
    const defaultLocale = ctx.project.defaultLocale
    const byKey = new Map<string, Map<string, TranslationRow>>()
    for (const row of rows) {
      const locales = byKey.get(row.key) ?? new Map<string, TranslationRow>()
      locales.set(row.locale, row)
      byKey.set(row.key, locales)
    }

    const states = new Map<string, TranslationStatus[]>()
    for (const key of new Set(keys)) {
      const byLocale = byKey.get(key) ?? new Map<string, TranslationRow>()
      const hasBase = hasLiveBase(bases, key)
      // The source as the *review* sees it: `rowsFor` filters `deletedAt: null`,
      // so a soft-deleted source is simply absent — which is exactly
      // `sourceLive: false`, and the reason a deleted source reads as
      // `source-removed` rather than as a source at version null.
      const sourceRow = byLocale.get(defaultLocale)
      const sourceVersion = versions.numberOf(sourceRow?.currentVersionId)

      states.set(
        key,
        ctx.project.locales.map((locale): TranslationStatus => {
          const row = byLocale.get(locale)
          if (!row) {
            return {
              locale,
              state: 'missing',
              fallbacks: [],
              version: null,
              publishedVersion: null,
              review: null,
            }
          }
          const numbers = {
            version: versions.numberOf(row.currentVersionId),
            publishedVersion: versions.numberOf(row.publishedVersionId),
          }
          if (locale === defaultLocale) {
            return { locale, state: 'source', fallbacks: [], ...numbers, review: null }
          }
          // Freshness is asked of every translation, whatever its type: a
          // Markdown translation goes stale the same way a json one does, even
          // though it has no partial state to be in.
          const review = reviewVerdict({
            review: row.review ?? null,
            defaultLocale,
            sourceVersion,
            sourceLive: sourceRow !== undefined,
            version: numbers.version,
          })
          if (row.type !== 'json') {
            return { locale, state: 'translated', fallbacks: [], ...numbers, review }
          }
          // A key with no live default-locale row has nothing to inherit from;
          // `mergedBody` answers that with `null` fallbacks, which is "nothing
          // inherited" here.
          const { fallbacks } = mergedBody(
            hasBase,
            bases.get(key)?.content,
            versions.contentOf(row.currentVersionId),
            schemas.shared.get(key) ?? NO_SHARED_PATHS,
            schemas.whole.get(key) ?? NO_WHOLE_PATHS,
          )
          const inherited = fallbacks ?? []
          return {
            locale,
            state: inherited.length > 0 ? 'partial' : 'translated',
            fallbacks: inherited,
            ...numbers,
            review,
          }
        }),
      )
    }
    return states
  }

  /**
   * Records that somebody looked at this translation beside its source.
   *
   * Both expected version numbers are verified *inside* the write's own
   * transaction rather than before it: a review is a statement about what the
   * reviewer actually read, and a save landing in between would otherwise
   * produce a reviewed state nobody ever looked at. Checking and writing in one
   * transaction is what makes that unreachable rather than unlikely.
   *
   * It writes nothing else. Reviewing is not publishing — neither locale goes
   * live — and it is not a save, so no version is appended and completeness is
   * unchanged.
   */
  async review(
    ctx: ContentContext,
    key: string,
    locale: string | undefined,
    input: ReviewInput,
  ): Promise<TranslationsView> {
    const parsed = parseRequestKey(key, COULD_NOT_REVIEW)
    // No translation of a lake can exist to review: see `translations`.
    if (isLakeKey(parsed.key)) throw new NotFoundException(NO_SUCH_DOCUMENT)
    const defaultLocale = ctx.project.defaultLocale
    const wanted = resolveLocale(ctx.project, locale, COULD_NOT_REVIEW)
    if (wanted === defaultLocale) {
      throw new FieldValidationException({ locale: SOURCE_NOT_REVIEWED }, COULD_NOT_REVIEW)
    }

    const session = await this.connection.startSession()
    try {
      // `withTransaction` rather than a manual start/commit/abort, as every
      // other write here does: it retries the whole callback on the transient
      // errors a replica set can raise mid-election.
      await session.withTransaction(async () => {
        const rows = await this.documents
          .find({
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            key: parsed.key,
            locale: { $in: [wanted, defaultLocale] },
            deletedAt: null,
          })
          .select({ _id: 1, locale: 1, currentVersionId: 1 })
          .session(session)
          .lean<
            { _id: Types.ObjectId; locale: string; currentVersionId?: Types.ObjectId | null }[]
          >()
          .exec()
        const translation = rows.find((row) => row.locale === wanted)
        if (!translation) throw new NotFoundException(NO_SUCH_DOCUMENT)
        const source = rows.find((row) => row.locale === defaultLocale)

        const ids = rows
          .map((row) => row.currentVersionId)
          .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
        const versions = ids.length
          ? await this.versions
              .find({ _id: { $in: ids } })
              .select({ number: 1 })
              .session(session)
              .lean<{ _id: Types.ObjectId; number: number }[]>()
              .exec()
          : []
        const numberOf = (id: Types.ObjectId | null | undefined): number | null =>
          id ? (versions.find((version) => version._id.equals(id))?.number ?? null) : null

        // A source that is not there is reported as a moved source rather than
        // as a 404: the translation the caller addressed does exist, and there
        // is simply nothing left to have reviewed it against.
        if (!source || numberOf(source.currentVersionId) !== input.sourceVersion) {
          throw new WriteConflictException(SOURCE_MOVED)
        }
        if (numberOf(translation.currentVersionId) !== input.version) {
          throw new WriteConflictException(TRANSLATION_MOVED)
        }

        await this.documents
          .updateOne(
            { _id: translation._id },
            {
              review: {
                sourceLocale: defaultLocale,
                sourceVersion: input.sourceVersion,
                version: input.version,
                reviewedBy: actorRef(ctx.actor),
                reviewedAt: new Date(),
              },
            },
          )
          .session(session)
          .exec()
      })
    } finally {
      await session.endSession()
    }

    // The whole view back, so the caller's panel is refreshed by the same read
    // it would have made next anyway.
    return this.translations(ctx, key)
  }
}
