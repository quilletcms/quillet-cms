import type { ExtractedEntry } from '../plain-text'
import { extractJson } from './json'
import { extractMarkdown } from './markdown'
import { extractText } from './text'

export { extractJson } from './json'
export { extractMarkdown } from './markdown'
export { extractText } from './text'

/**
 * A published body as the entries the index should hold for it.
 *
 * One place that knows which extractor a `type` gets, so the listener, the
 * subtree pass and the rebuild cannot disagree — a rebuild that split sections
 * differently from a publish would be an index that changed under a repair.
 *
 * A `json` or `text` document produces **one** entry, `sectionId: ''`,
 * `heading: ''`: neither has headings, and neither has an anchor to link to.
 */
export function extractEntries(
  type: string,
  content: unknown,
  assetUrls: RegExp | null,
): ExtractedEntry[] {
  if (type === 'md') return extractMarkdown(typeof content === 'string' ? content : '')
  const text = type === 'json' ? extractJson(content, assetUrls) : extractText(content)
  return [{ sectionId: '', heading: '', text }]
}
