import { INDEX_KEY, SCHEMAS_SEGMENT } from '../documents/key.util'

/**
 * Whether a key lives under `_lakes/` — re-exported so the write order reads
 * every key shape from this one module.
 */
export { isLakeKey } from '../documents/lake-key'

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
