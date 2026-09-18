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

/** A problem's path as the caller of a one-document summary knows it. */
function withoutEntry(path: string): string {
  return path.startsWith(ENTRY_PREFIX) ? path.slice(ENTRY_PREFIX.length) : path
}

type ReferrerRow = { key: string; locale: string; publishedVersionId: Types.ObjectId }

/**
 * One row per key: the one a reader in `locale` is served.
 *
 * The key's own translation where it has a live one, and otherwise the
 * default-locale row that reader falls back to — the same choice
 * `ResolverService` makes for them, made here over the rows `publishedRefs[]`
 * found.
 */
function readerRows(rows: ReferrerRow[], locale: string, defaultLocale: string): ReferrerRow[] {
  const byKey = new Map<string, ReferrerRow>()
  for (const row of rows) {
    if (row.locale !== locale && row.locale !== defaultLocale) continue
    if (!byKey.has(row.key) || row.locale === locale) byKey.set(row.key, row)
  }
  return [...byKey.values()]
}

/**
 * What a publish would change, for the person about to confirm one (feature
 * review F1).
 *
 * The checks are the publish's own (`PublishingService.dryRun`); what this adds
 * is the *reach*. Publishing a component changes every live page that inlines
 * it, and none of those pages is named in the request — so the summary walks
 * `publishedRefs[]` the way the delivery cache does, which is the question
 * readers ask: what the live version points at, whatever the draft has since
 * done with it.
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

    const { results, problems, targets } = await this.publishing.dryRun(ctx, [
      { key: parsed.key, locale: resolved },
    ])
    const result = results[0]
    if (!result || result.version === null) {
      // `dryRun` throws for both; this is the type system being told so.
      throw new Error(`impact: no dry-run result for ${parsed.key}@${resolved}`)
    }

    // An inlined reference obeys the *reader's* locale fallback, so a
    // translation reaches every referrer that locale's readers can see, not
    // only the referrers written in it. The default locale is read by whoever
    // has no translation of their own, so it reaches them all.
    const { affects, truncated } = await this.liveReferrers(
      ctx,
      parsed.key,
      isDefault ? null : resolved,
    )
    const fallbackLocales = isDefault ? await this.fallbackLocales(ctx, parsed.key) : []

    // One list, two shapes: `problems` is the map the publish's own 422 carries,
    // and `blockers` is the same refusals with the document each is about, so a
    // dialog can link rather than read a key out of the sentence.
    const blockers = Object.entries(problems).map(([path, message]) => ({
      path: withoutEntry(path),
      message,
      target: targets[path] ?? null,
    }))

    return {
      key: parsed.key,
      locale: resolved,
      version: result.version,
      status: result.status === 'unchanged' ? 'unchanged' : 'published',
      affects,
      ...(truncated ? { affectsTruncated: true as const } : {}),
      // The walk's own bounds, so what reads the summary says where it stops
      // without a second copy of these numbers.
      affectsLimit: MAX_AFFECTED,
      affectsDepth: REFERRER_HOPS,
      fallbackLocales,
      problems: Object.fromEntries(blockers.map((blocker) => [blocker.path, blocker.message])),
      blockers,
    }
  }

  /**
   * Live documents whose published body references `key`, and those whose
   * published body references one of *those*, up to `REFERRER_HOPS`.
   *
   * Found through `publishedRefs[]` and then confirmed on the published
   * version's body. The second pass stays because the index is wider than what
   * delivery *inlines* — a link's target is in it too — so a document that only
   * links here is found and then dropped, exactly as before.
   *
   * `translation` is the locale being published when it is not the default
   * one. An inlined reference is resolved in the *reader's* locale
   * (`ResolverService.inline`), so what a translation changes is what readers
   * of that locale are served — by a referrer written in their locale, and
   * equally by one they only reach through the default locale's row. The
   * affected identity is therefore the reader's locale, one row per key.
   */
  private async liveReferrers(
    ctx: ContentContext,
    key: string,
    translation: string | null,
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
          publishedRefs: { $in: frontier },
          deletedAt: null,
          publishedVersionId: { $ne: null },
          ...(translation === null
            ? {}
            : { locale: { $in: [translation, ctx.project.defaultLocale] } }),
        })
        .select({ key: 1, locale: 1, publishedVersionId: 1 })
        .sort({ key: 1, locale: 1 })
        // Two rows can answer for one key when a translation is published, and
        // the cap counts documents a reader sees rather than rows read.
        .limit((translation === null ? 1 : 2) * MAX_AFFECTED + 1)
        .lean<ReferrerRow[]>()
        .exec()
      const reachable =
        translation === null ? rows : readerRows(rows, translation, ctx.project.defaultLocale)
      if (reachable.length > MAX_AFFECTED) {
        truncated = true
        reachable.length = MAX_AFFECTED
      }
      if (reachable.length === 0) break

      const versions = await this.versions
        .find({ _id: { $in: reachable.map((row) => row.publishedVersionId) } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
      const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

      const next: string[] = []
      for (const row of reachable) {
        const live = refKeysOf(collectReferences(contentOf.get(String(row.publishedVersionId))))
        if (!live.some((target) => frontier.includes(target))) continue
        const locale = translation ?? row.locale
        affects.set(`${row.key}@${locale}`, { key: row.key, locale })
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
