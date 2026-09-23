import type { Types } from 'mongoose'
import type { CompareStatus } from './compare'
import type { PromotionKind, PromotionStatus } from './schemas/promotion.schema'

/** One row of the report — the wire shape of `compareItemSchema`. */
export type CompareItemView = {
  key: string
  locale: string
  status: CompareStatus
  type: string
  targetType: string | null
  title: string | null
  sourceVersion: number | null
  sourceHash: string | null
  targetVersion: number | null
  targetHash: string | null
  metadataDiffers: boolean
  missingRefs: string[]
}

/** The counts over the whole scope, on the first page only. */
export type CompareSummary = {
  added: number
  changed: number
  removed: number
  unchanged: number
}

/** What `POST …/compare` answers. */
export type CompareResponse = {
  from: string
  to: string
  summary: CompareSummary | null
  items: CompareItemView[]
  nextCursor: string | null
}

/** What one entry of a promotion did (§5.3). */
export type PromoteResultView = {
  key: string
  locale: string
  status: PromotionStatus
  /** The number the target holds now; `null` after a deletion. */
  version: number | null
  /** `null` when `publish` was false; otherwise what this call did to delivery. */
  publishStatus: 'published' | 'unchanged' | null
}

/** What `POST …/promote` answers: the record's id, and a row per entry. */
export type PromoteResponse = { promotion: string; results: PromoteResultView[] }

/** The totals a record stores, so the listing needs no `entries` (§3.1). */
export type PromotionCountsView = {
  created: number
  updated: number
  unchanged: number
  deleted: number
  notFound: number
  published: number
}

/** The compare scope a record was made under, as it arrived. */
export type PromotionScopeView = { prefix: string; locales: string[] | null }

/** One record of the trail, without the entries it applied (§7). */
export type PromotionSummaryView = {
  id: string
  kind: PromotionKind
  /** The source's key as the record stored it — never a lookup, so a deleted source still reads. */
  from: string
  to: string
  actor: string
  at: string
  scope: PromotionScopeView[] | null
  publish: boolean
  message: string
  counts: PromotionCountsView
}

/** One entry of a record, and what became of it. */
export type PromotionEntryView = {
  key: string
  locale: string
  status: PromotionStatus
  /** The number the target holds now; `null` after a deletion. */
  version: number | null
  /** Whether *this call* made it live. */
  published: boolean
}

/** One record with its entries — what the one-record route answers. */
export type PromotionView = PromotionSummaryView & { entries: PromotionEntryView[] }

/** A keyset page of the trail, newest first. */
export type PromotionPage = { items: PromotionSummaryView[]; nextCursor: string | null }

/**
 * A record as the collection holds it, which is more than the wire carries.
 *
 * Named here rather than taken from the model, because the two reads project
 * different fields off the same document and neither of them wants the ids the
 * record is indexed on.
 */
export type PromotionRow = {
  _id: Types.ObjectId
  kind: PromotionKind
  fromKey: string
  toKey: string
  actor: string
  at: Date
  scope: PromotionScopeView[] | null
  publish: boolean
  message: string
  counts: PromotionCountsView
}

/**
 * A stored record as `PromotionSummaryView`.
 *
 * Field by field rather than a spread: `_id`, `projectId`, `fromEnvId` and
 * `toEnvId` are how the collection is indexed and none of them is anybody's
 * business on the wire — and a spread would put every one of them there the
 * day the model grows another.
 */
export function toPromotionSummaryView(row: PromotionRow): PromotionSummaryView {
  return {
    id: row._id.toString(),
    kind: row.kind,
    from: row.fromKey,
    to: row.toKey,
    actor: row.actor,
    at: row.at.toISOString(),
    scope: row.scope?.map((entry) => ({ prefix: entry.prefix, locales: entry.locales })) ?? null,
    publish: row.publish,
    message: row.message,
    counts: {
      created: row.counts.created,
      updated: row.counts.updated,
      unchanged: row.counts.unchanged,
      deleted: row.counts.deleted,
      notFound: row.counts.notFound,
      published: row.counts.published,
    },
  }
}

/** The same, with the entries the record applied, in request order. */
export function toPromotionView(
  row: PromotionRow & { entries: PromotionEntryView[] },
): PromotionView {
  return {
    ...toPromotionSummaryView(row),
    entries: row.entries.map((entry) => ({
      key: entry.key,
      locale: entry.locale,
      status: entry.status,
      version: entry.version,
      published: entry.published,
    })),
  }
}
