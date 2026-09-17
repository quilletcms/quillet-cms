import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import { SchemasService } from '../schemas/schemas.service'
import { defaultLocaleBodies, hasLiveBase, mergedBody, type LocaleBases } from './bases'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { NO_SUCH_DOCUMENT, parseRequestKey, resolveLocale } from './inputs'
import { NO_SHARED_PATHS, type SharedPaths } from './merge'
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

type Row = {
  locale: string
  type: string
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
  review?: TranslationReview | null
}

type VersionRow = { _id: Types.ObjectId; number: number; content?: unknown }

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

  async translations(ctx: ContentContext, key: string): Promise<TranslationsView> {
    const parsed = parseRequestKey(key, COULD_NOT_LIST_TRANSLATIONS)
    const defaultLocale = ctx.project.defaultLocale

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        deletedAt: null,
      })
      .select({ locale: 1, type: 1, currentVersionId: 1, publishedVersionId: 1, review: 1 })
      .lean<Row[]>()
      .exec()
    if (rows.length === 0) throw new NotFoundException(NO_SUCH_DOCUMENT)
    const byLocale = new Map(rows.map((row) => [row.locale, row]))

    const ids = rows.flatMap((row) =>
      [row.currentVersionId, row.publishedVersionId].filter(
        (id): id is Types.ObjectId => id !== null && id !== undefined,
      ),
    )
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, content: 1 })
          .lean<VersionRow[]>()
          .exec()
      : []
    const versionOf = new Map(versions.map((version) => [String(version._id), version]))
    const numberOf = (id: Types.ObjectId | null | undefined): number | null =>
      id ? (versionOf.get(String(id))?.number ?? null) : null
    const contentOf = (id: Types.ObjectId | null | undefined): unknown =>
      id ? versionOf.get(String(id))?.content : undefined

    // The default locale's body *and* the key's binding, from the one reader a
    // save and a publish resolve a translation with: the row is read without a
    // `deletedAt` clause there, because a soft-deleted row no longer has a body
    // to merge over but is still where the key's binding is written down
    // (`defaultLocaleBindings`). Deriving either half from the live-only query
    // above would be a second reader of that rule, and the second reader is how
    // this has gone wrong before.
    const bases = await defaultLocaleBodies(
      { documents: this.documents, versions: this.versions },
      ctx,
      [parsed.key],
      'current',
    )
    const hasBase = hasLiveBase(bases, parsed.key)
    const shared = await this.sharedPathsFor(ctx, parsed.key, bases)

    // The source as the *review* sees it: the live-row query above already
    // filters `deletedAt: null`, so a soft-deleted source is simply absent —
    // which is exactly `sourceLive: false`, and the reason a deleted source
    // reads as `source-removed` rather than as a source at version null.
    const sourceRow = byLocale.get(defaultLocale)
    const sourceVersion = numberOf(sourceRow?.currentVersionId)

    const locales = ctx.project.locales.map((locale): TranslationStatus => {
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
        version: numberOf(row.currentVersionId),
        publishedVersion: numberOf(row.publishedVersionId),
      }
      if (locale === defaultLocale) {
        return { locale, state: 'source', fallbacks: [], ...numbers, review: null }
      }
      // Freshness is asked of every translation, whatever its type: a Markdown
      // translation goes stale the same way a json one does, even though it
      // has no partial state to be in.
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
        bases.get(parsed.key)?.content,
        contentOf(row.currentVersionId),
        shared,
      )
      const inherited = fallbacks ?? []
      return {
        locale,
        state: inherited.length > 0 ? 'partial' : 'translated',
        fallbacks: inherited,
        ...numbers,
        review,
      }
    })

    return { key: parsed.key, defaultLocale, locales }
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

  /**
   * The paths the key's component shares across locales, read from the schema
   * in force for the key — the same binding rule every other surface uses.
   */
  private async sharedPathsFor(
    ctx: ContentContext,
    key: string,
    bases: LocaleBases,
  ): Promise<SharedPaths> {
    // No live base is no merge at all (`mergedBody`), so there is nothing for a
    // shared path to be kept out of — and two queries not to make for a key
    // that only exists in translation.
    if (!hasLiveBase(bases, key)) return NO_SHARED_PATHS
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      [key],
      ctx.project.defaultLocale,
    )
    // The document half says nothing of its own on purpose: what is being
    // resolved is the *key's* schema, and the key's binding is the only place
    // that is written down. Repeating it on both arguments would be one rule
    // with two readers again.
    const { effectiveSchema } = effectiveSchemaOf(
      { key, type: 'json', schemaName: null, boundSchema: null },
      settings.get(key)?.defaultSchema ?? null,
      bases.get(key)?.binding ?? NO_KEY_BINDING,
    )
    if (effectiveSchema === null) return NO_SHARED_PATHS
    return this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'current')
  }
}
