import {
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_JSON_DEPTH,
  MAX_JSON_STRING_LEAVES,
  collapse,
  truncateBytes,
} from '../plain-text'

/** A Mongo ObjectId as a caller would ever see one: 24 lowercase hex digits. */
const HEX_ID = /^[0-9a-f]{24}$/

/**
 * Every string leaf of a json body, in document order, joined with one space.
 *
 * Three exclusions, and each of them is about something that is not a word
 * anybody searches for (spec §4.3):
 *
 * - An object carrying `$ref` or `$asset` is skipped **whole**. A reference's
 *   value is another document's key and is indexed under that document; an
 *   asset pointer is an id, and the `alt` beside it belongs to the asset row.
 * - A leaf that *is* one of this deployment's asset URLs, or is a 24-character
 *   hex id, is dropped. Both are identifiers a public answer should not be
 *   quoting back.
 * - The depth and leaf caps.
 *
 * The schema is deliberately **not** consulted. A schema could mark a field
 * non-searchable, and it is tempting, but it would make the index depend on
 * the published schema in force at index time — so publishing a schema would
 * have to reindex every document bound to it. `searchable` is the flag this
 * slice honours, at document and folder level.
 *
 * `assetUrls` is handed in rather than read here: `AssetUrls.matcherFor` is
 * where the shape of an asset URL is decided, and a pattern reassembled by
 * different hands is one that will eventually disagree with it. `null` for a
 * caller that has no project slug to build one from.
 */
export function extractJson(content: unknown, assetUrls: RegExp | null): string {
  // Anchored once, and without `g`: the question is whether the leaf *is* a
  // URL, not whether it contains one. A `lastIndex` shared between leaves
  // would make the answer depend on the leaf before it.
  const whole =
    assetUrls === null
      ? null
      : new RegExp(`^(?:${assetUrls.source})$`, assetUrls.flags.replace('g', ''))

  const leaves: string[] = []
  const walk = (value: unknown, depth: number): void => {
    if (leaves.length >= MAX_JSON_STRING_LEAVES || depth > MAX_JSON_DEPTH) return
    if (typeof value === 'string') {
      if (HEX_ID.test(value)) return
      if (whole?.test(value)) return
      const text = collapse(value)
      if (text !== '') leaves.push(text)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
      return
    }
    if (value === null || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    if ('$ref' in record || '$asset' in record) return
    for (const item of Object.values(record)) walk(item, depth + 1)
  }
  walk(content, 1)
  return truncateBytes(leaves.join(' '), MAX_DOCUMENT_TEXT_BYTES)
}
