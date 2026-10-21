/** Where a document stands against what its sites are reading (spec §5.2). */
export type ContentState = 'live' | 'changed' | 'draft'

/**
 * The state, from the two numbers every listing row already carries.
 *
 * Draft when nothing has been published, and only then (spec §5.2). Published
 * when the published version is the current one, Changed when it is behind.
 *
 * Two cases the API should not produce still get an answer rather than a
 * fourth state: a published version with no current one is Changed — something
 * is live and the head is not it, which is what the editor's publish controls
 * say too — and a published version ahead of the current one reads as
 * Published.
 */
export function contentStatus(row: {
  version: number | null
  publishedVersion: number | null
}): ContentState {
  if (row.publishedVersion === null) return 'draft'
  if (row.version === null) return 'changed'
  return row.publishedVersion < row.version ? 'changed' : 'live'
}

/** The word for each state, which is what carries the meaning (spec §4). */
export const CONTENT_STATE_LABEL: Record<ContentState, string> = {
  live: 'Published',
  changed: 'Changed',
  draft: 'Draft',
}
