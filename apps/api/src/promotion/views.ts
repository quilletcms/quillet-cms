import type { CompareStatus } from './compare'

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
