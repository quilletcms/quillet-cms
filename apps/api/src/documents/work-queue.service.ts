import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, QueryFilter } from 'mongoose'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import type { ContentContext } from './context'
import { decodeCursor, encodeCursor, parsePrefix, resolveLocale } from './inputs'
import { ABOVE_EVERY_KEY, INDEX_KEY } from './key.util'
import { LAKES_PREFIX } from './lake-key'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { TranslationsService, type TranslationRow } from './translations.service'
import type { TranslationStatus, WorkQueueItem, WorkQueuePage, WorkQueueView } from './views'

/**
 * How many distinct keys one request may look at.
 *
 * The bound on the work, and the reason the cursor counts keys rather than
 * matches: a view that matches nothing still walks this many keys and then
 * hands back where it stopped, so draining it is a fixed number of requests
 * instead of one long one.
 */
export const SCAN_LIMIT = 500

/** The most rows one page will carry, and the number it carries unasked. */
export const QUEUE_MAX_LIMIT = 200
export const QUEUE_DEFAULT_LIMIT = 100

/** The heading on every 422 this route raises. */
export const COULD_NOT_LIST_WORK = 'Could not list the unfinished work.'

/** Everything a queue request may say, before any of it has been checked. */
export type WorkQueueQuery = {
  view: WorkQueueView
  prefix?: string
  locale?: string
  schema?: string
  /** Already bounded by the controller: 1 to `QUEUE_MAX_LIMIT`. */
  limit: number
  cursor?: string
}

/** Content definitions are not content: a component has no translations to finish. */
const SCHEMA_DOCUMENT = new RegExp(`^${SCHEMAS_PREFIX}`)

/**
 * Nor is a data lake: it exists only in the default locale, so every other
 * locale would read as missing for ever, and the copies it points at are
 * already work items of their own.
 */
const LAKE_DOCUMENT = new RegExp(`^${LAKES_PREFIX}`)

/**
 * Unfinished work, found by scanning keys in order and asking each one the
 * question the Translations panel asks — batched, so a page costs a handful of
 * queries rather than five per key.
 *
 * Batched rather than stored: a summary kept on the row would need refreshing
 * on every source save, translation save, schema change, locale change,
 * deletion and restoration, and one missed trigger is a queue that lies. The
 * largest project in use today is well under `SCAN_LIMIT` keys — one request —
 * and a ten-thousand-key project drains a view in twenty, which is the point at
 * which stored summaries and their refresh triggers would earn their cost.
 *
 * The cursor is where the *scan* stopped, not where the matches stopped, so a
 * view with almost nothing in it still ends instead of paging for ever.
 */
@Injectable()
export class WorkQueueService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    private readonly translations: TranslationsService,
  ) {}

  async page(ctx: ContentContext, query: WorkQueueQuery): Promise<WorkQueuePage> {
    const prefix = parsePrefix(query.prefix, COULD_NOT_LIST_WORK)
    const cursor = decodeCursor(query.cursor, COULD_NOT_LIST_WORK)
    // A filter rather than a default, as a listing's `locale` is: a view spans
    // every locale unless one is named. It is still checked, so a typo answers
    // rather than returning nothing at all.
    if (query.locale !== undefined && query.locale !== '') {
      resolveLocale(ctx.project, query.locale, COULD_NOT_LIST_WORK)
    }

    const { keys, rows, truncated } = await this.scan(ctx, prefix, cursor)
    const [versions, bases] = await Promise.all([
      this.translations.versionsFor(rows),
      this.translations.basesFor(ctx, keys),
    ])
    const schemas = await this.translations.schemasForKeys(ctx, keys, rows, bases)
    const states = this.translations.statesFor(ctx, keys, rows, versions, bases, schemas)

    // Nested rather than a composite string key: a key is a path and a locale
    // is a tag, and inventing a separator between them is inventing a way for
    // two different pairs to collide.
    const rowOf = new Map<string, Map<string, TranslationRow>>()
    for (const row of rows) {
      const locales = rowOf.get(row.key) ?? new Map<string, TranslationRow>()
      locales.set(row.locale, row)
      rowOf.set(row.key, locales)
    }
    const localeOrder = new Map(ctx.project.locales.map((locale, index) => [locale, index]))
    const after = cursor?.locale ? (localeOrder.get(cursor.locale) ?? -1) : -1

    // Every match over the keys scanned, then cut to the page. Bounded by the
    // scan, and knowing the whole set is what lets the answer say honestly
    // whether anything is left rather than handing out a cursor that leads to
    // an empty page.
    const matches: WorkQueueItem[] = []
    for (const key of keys) {
      const effectiveSchema = schemas.effectiveSchema.get(key) ?? null
      if (query.schema !== undefined && query.schema !== '' && effectiveSchema !== query.schema) {
        continue
      }
      for (const status of states.get(key) ?? []) {
        if (query.locale !== undefined && query.locale !== '' && status.locale !== query.locale) {
          continue
        }
        // Resuming inside a key: the page before ended in the middle of this
        // one, and the locales it already carried must not come round again.
        if (
          cursor?.locale &&
          key === cursor.key &&
          (localeOrder.get(status.locale) ?? 0) <= after
        ) {
          continue
        }
        if (!matchesView(query.view, status)) continue
        matches.push(this.itemOf(ctx, key, status, effectiveSchema, rowOf, rows))
      }
    }

    const items = matches.slice(0, query.limit)
    const last = items[items.length - 1]
    const dropped = matches[query.limit]
    const lastKey = keys[keys.length - 1]
    return {
      view: query.view,
      items,
      nextCursor:
        dropped !== undefined && last !== undefined
          ? // The page filled before the scan ran out. Where the next one
            // resumes depends on whether this key still has rows to give: a
            // locale means "carry on inside this key", an empty one means the
            // key is finished and the scan may start after it.
            encodeCursor({
              key: last.key,
              locale: dropped.key === last.key ? last.locale : '',
            })
          : truncated && lastKey !== undefined
            ? // The scan hit its own bound, so the next one resumes at the key
              // after the last one looked at — whether or not it matched.
              encodeCursor({ key: lastKey, locale: '' })
            : null,
      scanned: keys.length,
    }
  }

  /**
   * The next `SCAN_LIMIT` distinct keys in order, and every live row of them.
   *
   * One query for both: the rows are what the states are computed from, and
   * reading the keys first and the rows second would be the same scan twice.
   * Mongo cannot limit a `distinct`, so the rows are read sorted by key and the
   * keys counted off them — at most `locales.length` rows per key, with one row
   * to spare so a truncated scan can be told from an exhausted one.
   */
  private async scan(
    ctx: ContentContext,
    prefix: string,
    cursor: { key: string; locale: string } | null,
  ): Promise<{ keys: string[]; rows: TranslationRow[]; truncated: boolean }> {
    const conditions: QueryFilter<DocumentDocument>[] = [
      {
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        // Folder metadata is not content, and neither is a component or a
        // lake: an `_index` holds settings, a `_schemas/` document is the
        // definition the content is measured against and a `_lakes/` document
        // points at copies. None is work an editor finishes.
        key: { $not: INDEX_KEY },
      },
      { key: { $not: SCHEMA_DOCUMENT } },
      { key: { $not: LAKE_DOCUMENT } },
    ]
    if (prefix !== '') {
      conditions.push({ key: { $gte: prefix, $lt: prefix + ABOVE_EVERY_KEY } })
    }
    if (cursor) {
      // `$gte` when the cursor stopped inside a key, so the locales it had not
      // reached yet are still found; `$gt` when the key was finished.
      conditions.push({ key: cursor.locale ? { $gte: cursor.key } : { $gt: cursor.key } })
    }

    const perKey = Math.max(ctx.project.locales.length, 1)
    // One row past the largest complete scan, purely to learn whether the last
    // key read was whole.
    const cap = SCAN_LIMIT * perKey + 1
    const rows = await this.documents
      .find({ $and: conditions })
      .sort({ key: 1, locale: 1 })
      .limit(cap)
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

    let keys: string[] = []
    for (const row of rows) {
      if (keys[keys.length - 1] !== row.key) keys.push(row.key)
    }
    let truncated = false
    if (rows.length === cap) {
      // The last key may have rows this scan did not reach, so it is not this
      // page's to answer for.
      keys.pop()
      truncated = true
    }
    if (keys.length > SCAN_LIMIT) {
      keys = keys.slice(0, SCAN_LIMIT)
      truncated = true
    }
    const kept = new Set(keys)
    return { keys, rows: rows.filter((row) => kept.has(row.key)), truncated }
  }

  /**
   * One row of the answer.
   *
   * A locale that is missing has no row to be labelled or dated by, so it
   * borrows its title and type from the key's default-locale row — which is
   * where the work would start, and what the editor is looking for in the list.
   */
  private itemOf(
    ctx: ContentContext,
    key: string,
    status: TranslationStatus,
    effectiveSchema: string | null,
    rowOf: Map<string, Map<string, TranslationRow>>,
    rows: readonly TranslationRow[],
  ): WorkQueueItem {
    const locales = rowOf.get(key)
    const row = locales?.get(status.locale)
    const fallback =
      row ?? locales?.get(ctx.project.defaultLocale) ?? rows.find((one) => one.key === key)
    return {
      key,
      locale: status.locale,
      title: fallback?.title ?? null,
      type: fallback?.type ?? 'json',
      effectiveSchema,
      version: status.version,
      publishedVersion: status.publishedVersion,
      updatedAt: row?.updatedAt ?? null,
      state: status.state,
      fallbacks: status.fallbacks,
      review: status.review,
    }
  }
}

/**
 * Whether one locale of one key belongs in the view asked for.
 *
 * `unpublished` is the one that is not a translation question: it asks whether
 * the draft has moved past what is live, in any locale, the source included.
 */
function matchesView(view: WorkQueueView, status: TranslationStatus): boolean {
  switch (view) {
    case 'unpublished':
      return status.version !== null && status.version !== status.publishedVersion
    case 'missing':
      return status.state === 'missing'
    case 'partial':
      return status.state === 'partial'
    case 'needs-review':
      return status.review?.needed === true
  }
}
