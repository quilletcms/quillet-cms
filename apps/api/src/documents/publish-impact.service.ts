import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { collectReferences, refKeysOf } from '../schemas/references'
import type { ContentContext } from './context'
import { parseRequestKey, resolveLocale } from './inputs'
import { COULD_NOT_PUBLISH, PublishingService } from './publishing.service'
import { REFERRER_HOPS } from './resolved'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import type { AffectedDocument, PublishImpactView } from './views'

/** Per hop. The same cap the references route has, for the same reason: nobody reads past it. */
export const MAX_AFFECTED = 200

/** The entry prefix a single-target dry run puts on every problem. */
const ENTRY_PREFIX = 'documents.0.'

type ReferrerRow = { key: string; locale: string; publishedVersionId: Types.ObjectId }

/**
 * What a publish would change, for the person about to confirm one (feature
 * review F1).
 *
 * The checks are the publish's own (`PublishingService.dryRun`); what this adds
 * is the *reach*. Publishing a component changes every live page that inlines
 * it, and none of those pages is named in the request — so the summary walks
 * `refs[]` the way the delivery cache does, but keeps only rows that are live
 * and whose *published* body still points here. `refs[]` follows the draft, so
 * a row can be in the index for a reference its live version does not hold.
 */
@Injectable()
export class PublishImpactService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly publishing: PublishingService,
  ) {}

  async impact(
    ctx: ContentContext,
    key: string,
    locale: string | undefined,
  ): Promise<PublishImpactView> {
    const parsed = parseRequestKey(key, COULD_NOT_PUBLISH)
    const resolved = resolveLocale(ctx.project, locale, COULD_NOT_PUBLISH)
    const isDefault = resolved === ctx.project.defaultLocale

    const { results, problems } = await this.publishing.dryRun(ctx, [
      { key: parsed.key, locale: resolved },
    ])
    const result = results[0]
    if (!result || result.version === null) {
      // `dryRun` throws for both; this is the type system being told so.
      throw new Error(`impact: no dry-run result for ${parsed.key}@${resolved}`)
    }

    // A translation is inlined only by pages in its own locale; the default
    // locale is what every other locale falls back to, so it reaches them all.
    const { affects, truncated } = await this.liveReferrers(
      ctx,
      parsed.key,
      isDefault ? null : resolved,
    )
    const fallbackLocales = isDefault ? await this.fallbackLocales(ctx, parsed.key) : []

    return {
      key: parsed.key,
      locale: resolved,
      version: result.version,
      status: result.status === 'unchanged' ? 'unchanged' : 'published',
      affects,
      ...(truncated ? { affectsTruncated: true as const } : {}),
      fallbackLocales,
      problems: Object.fromEntries(
        Object.entries(problems).map(([path, message]) => [
          path.startsWith(ENTRY_PREFIX) ? path.slice(ENTRY_PREFIX.length) : path,
          message,
        ]),
      ),
    }
  }

  /**
   * Live documents whose published body references `key`, and those whose
   * published body references one of *those*, up to `REFERRER_HOPS`.
   *
   * Found through `refs[]` and then confirmed on the published version: the
   * index is about the draft, and the question is about what readers hold.
   */
  private async liveReferrers(
    ctx: ContentContext,
    key: string,
    onlyLocale: string | null,
  ): Promise<{ affects: AffectedDocument[]; truncated: boolean }> {
    const affects = new Map<string, AffectedDocument>()
    const seenKeys = new Set([key])
    let frontier = [key]
    let truncated = false

    for (let hop = 0; hop < REFERRER_HOPS && frontier.length > 0; hop++) {
      const rows = await this.documents
        .find({
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          refs: { $in: frontier },
          deletedAt: null,
          publishedVersionId: { $ne: null },
          ...(onlyLocale === null ? {} : { locale: onlyLocale }),
        })
        .select({ key: 1, locale: 1, publishedVersionId: 1 })
        .sort({ key: 1, locale: 1 })
        .limit(MAX_AFFECTED + 1)
        .lean<ReferrerRow[]>()
        .exec()
      if (rows.length > MAX_AFFECTED) {
        truncated = true
        rows.length = MAX_AFFECTED
      }
      if (rows.length === 0) break

      const versions = await this.versions
        .find({ _id: { $in: rows.map((row) => row.publishedVersionId) } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
      const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

      const next: string[] = []
      for (const row of rows) {
        const live = refKeysOf(collectReferences(contentOf.get(String(row.publishedVersionId))))
        if (!live.some((target) => frontier.includes(target))) continue
        affects.set(`${row.key}@${row.locale}`, { key: row.key, locale: row.locale })
        if (!seenKeys.has(row.key)) {
          seenKeys.add(row.key)
          next.push(row.key)
        }
      }
      frontier = next
    }

    return {
      affects: [...affects.values()].sort(
        (a, b) => a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale),
      ),
      truncated,
    }
  }

  /** The project's other locales with no live row for `key`: served the default's version whole. */
  private async fallbackLocales(ctx: ContentContext, key: string): Promise<string[]> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key,
        deletedAt: null,
        publishedVersionId: { $ne: null },
      })
      .select({ locale: 1 })
      .lean<{ locale: string }[]>()
      .exec()
    const live = new Set(rows.map((row) => row.locale))
    return ctx.project.locales.filter(
      (locale) => locale !== ctx.project.defaultLocale && !live.has(locale),
    )
  }
}
