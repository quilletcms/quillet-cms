import { INDEX_KEY, SCHEMAS_SEGMENT } from '../documents/key.util'

/** `_schemas/` — the prefix a schema document's key starts with. */
export const SCHEMAS_PREFIX = `${SCHEMAS_SEGMENT}/`

/**
 * Whether a key is a folder's settings document.
 *
 * `INDEX_KEY` rather than `endsWith('_index')`, so `landing/my_index` is not
 * mistaken for one: the pattern anchors the segment.
 */
export function isIndexKey(key: string): boolean {
  return INDEX_KEY.test(key)
}
