import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { SchemasService } from '../schemas/schemas.service'
import { mergedBody } from './bases'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { NO_SUCH_DOCUMENT, parseRequestKey } from './inputs'
import { NO_SHARED_PATHS, type SharedPaths } from './merge'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import {
  effectiveSchemaOf,
  NO_KEY_BINDING,
  type KeyBinding,
  type TranslationsView,
  type TranslationStatus,
} from './views'

export const TRANSLATION_STATES = ['source', 'missing', 'partial', 'translated'] as const

export const COULD_NOT_LIST_TRANSLATIONS = 'Could not list the translations.'

type Row = {
  locale: string
  type: string
  schemaName?: string | null
  boundSchema?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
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
      .select({
        locale: 1,
        type: 1,
        schemaName: 1,
        boundSchema: 1,
        currentVersionId: 1,
        publishedVersionId: 1,
      })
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

    const source = byLocale.get(defaultLocale)
    const shared = await this.sharedPathsFor(ctx, parsed.key, source)

    const locales = ctx.project.locales.map((locale): TranslationStatus => {
      const row = byLocale.get(locale)
      if (!row) {
        return { locale, state: 'missing', fallbacks: [], version: null, publishedVersion: null }
      }
      const numbers = {
        version: numberOf(row.currentVersionId),
        publishedVersion: numberOf(row.publishedVersionId),
      }
      if (locale === defaultLocale) return { locale, state: 'source', fallbacks: [], ...numbers }
      if (row.type !== 'json') return { locale, state: 'translated', fallbacks: [], ...numbers }
      // A key with no default-locale row has nothing to inherit from; `mergedBody`
      // answers that with `null` fallbacks, which is "nothing inherited" here.
      const { fallbacks } = mergedBody(
        source !== undefined,
        contentOf(source?.currentVersionId),
        contentOf(row.currentVersionId),
        shared,
      )
      const inherited = fallbacks ?? []
      return {
        locale,
        state: inherited.length > 0 ? 'partial' : 'translated',
        fallbacks: inherited,
        ...numbers,
      }
    })

    return { key: parsed.key, defaultLocale, locales }
  }

  /**
   * The paths the key's component shares across locales, read from the schema
   * in force for the key — the same binding rule every other surface uses.
   */
  private async sharedPathsFor(
    ctx: ContentContext,
    key: string,
    source: Row | undefined,
  ): Promise<SharedPaths> {
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      [key],
      ctx.project.defaultLocale,
    )
    const binding: KeyBinding = source
      ? { schemaName: source.schemaName ?? null, boundSchema: source.boundSchema ?? null }
      : NO_KEY_BINDING
    const { effectiveSchema } = effectiveSchemaOf(
      {
        key,
        type: 'json',
        schemaName: source?.schemaName ?? null,
        boundSchema: source?.boundSchema ?? null,
      },
      settings.get(key)?.defaultSchema ?? null,
      binding,
    )
    if (effectiveSchema === null) return NO_SHARED_PATHS
    return this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'current')
  }
}
