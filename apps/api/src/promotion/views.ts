import type { CompareStatus } from './compare'
import type { PromotionStatus } from './schemas/promotion.schema'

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
