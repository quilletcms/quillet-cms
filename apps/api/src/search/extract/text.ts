import { MAX_DOCUMENT_TEXT_BYTES, collapse, truncateBytes } from '../plain-text'

/**
 * A `text` body: as it stands, whitespace-collapsed. Nothing is parsed.
 *
 * A `text` document is text because its author said it is not Markdown, and
 * reading a `#` in one as a heading would be this API deciding otherwise.
 */
export function extractText(content: unknown): string {
  if (typeof content !== 'string') return ''
  return truncateBytes(collapse(content), MAX_DOCUMENT_TEXT_BYTES)
}
