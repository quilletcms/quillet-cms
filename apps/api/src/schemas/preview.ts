/**
 * How much of a preview value is kept.
 *
 * It labels a row in a list, a picker and a validate report — a hundred and
 * twenty characters is more than any of those can draw, and the cut is here
 * rather than in the client so every client draws the same label and the row
 * does not carry a paragraph for a tree that shows one line.
 */
export const PREVIEW_LIMIT = 120

/**
 * The root property a schema names as its preview, or `null`.
 *
 * The root's only, because that is what the setting is (§2.1): a `preview` on
 * a group names a field the listing cannot read, and is refused on save.
 */
export function previewFieldOf(schema: unknown): string | null {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return null
  const keyword = (schema as Record<string, unknown>)['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return null
  const preview = (keyword as { preview?: unknown }).preview
  return typeof preview === 'string' && preview !== '' ? preview : null
}

/**
 * The label a body gives an instance, or `null`.
 *
 * Trimmed, because a field of spaces is a label nobody can see, and cut,
 * because the row is metadata rather than content. A value that is not a
 * non-empty string is no label at all — including the case where the schema's
 * preview field is one the body does not hold, which is every instance created
 * before the field was filled in.
 *
 * Cut by *code point*, not by `String.prototype.slice`: an emoji or any other
 * astral character is a surrogate pair in a JavaScript string, and cutting
 * between its halves stores a lone surrogate — which is not a character, does
 * not round-trip through JSON for every client, and draws as a replacement
 * box. A label is a thing a person reads, so the unit is the thing they see.
 */
export function previewOf(content: unknown, field: string | null): string | null {
  if (field === null) return null
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return null
  const value = (content as Record<string, unknown>)[field]
  return typeof value === 'string' ? excerptOf(value) : null
}

/**
 * `text` trimmed and cut to `PREVIEW_LIMIT` code points, or `null` when
 * nothing visible is left.
 *
 * The cut `previewOf` makes, for a caller that already holds the string — a
 * data lake's field row previews a text or Markdown copy's whole body. One
 * rule for both, so every label the API cuts is cut the same way, by the
 * character a person sees rather than by UTF-16 unit.
 */
export function excerptOf(text: string): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const characters = [...trimmed]
  return characters.length > PREVIEW_LIMIT ? characters.slice(0, PREVIEW_LIMIT).join('') : trimmed
}
