/**
 * One row of the index, before it knows which document it belongs to.
 *
 * The extractors answer these and nothing else: what a `key`, a `locale`, a
 * `title` or a `publishedVersionId` are is the index service's business, and
 * an extractor that knew them would be a pure function with a database in it.
 */
export type ExtractedEntry = {
  /** `''` for the document's own entry; the section's anchor otherwise. */
  sectionId: string
  /** The section's heading text, `''` on the document's own entry. */
  heading: string
  /** Plain text, whitespace-collapsed, already cut to its cap. */
  text: string
}

/** How much text one section's entry may carry (spec §3.4). */
export const MAX_SECTION_TEXT_BYTES = 8192

/** How much the document's own entry may carry — it holds all of the text. */
export const MAX_DOCUMENT_TEXT_BYTES = 32768

/**
 * How many sections get an entry of their own.
 *
 * Past it a section's text is still inside the document entry, up to that
 * entry's own cap, so the page is still findable — just not at its 51st
 * anchor.
 */
export const MAX_SECTIONS_PER_DOCUMENT = 50

/** How many string leaves a json body contributes. */
export const MAX_JSON_STRING_LEAVES = 2000

/** How deep the json walk goes before it stops. */
export const MAX_JSON_DEPTH = 20

/**
 * Every run of whitespace as one space, ends trimmed.
 *
 * The one shape every extractor answers in, because it is the shape the slug
 * is defined over (§4.2) and the shape a snippet is cut out of (§6.7): a
 * newline inside a stored `text` would put a line break in the middle of a
 * search result.
 */
export function collapse(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/**
 * `text`, cut to at most `limit` **UTF-8 bytes**, at a whitespace boundary.
 *
 * Bytes rather than characters because that is what Mongo stores and what a
 * document size limit is expressed in — a cap counted in characters would let
 * a page of Japanese store three times what a page of English does.
 *
 * Cut rather than refused: a publish may never fail because a page is long
 * (§3.4). Nothing reports the truncation to a reader, and there is no field on
 * a hit that says so — adding one would be telling the public web how long
 * somebody's page is.
 *
 * Slicing a `Buffer` can land in the middle of a codepoint, which decodes as a
 * single U+FFFD at the end; it is dropped rather than stored, and then the cut
 * moves back to the last space so a snippet never opens mid-word.
 */
export function truncateBytes(text: string, limit: number): string {
  if (Buffer.byteLength(text, 'utf8') <= limit) return text
  let cut = Buffer.from(text, 'utf8').subarray(0, limit).toString('utf8')
  if (cut.endsWith('�')) cut = cut.slice(0, -1)
  const space = cut.lastIndexOf(' ')
  return (space > 0 ? cut.slice(0, space) : cut).trimEnd()
}
