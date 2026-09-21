/**
 * The anchor a heading gets, and the one string this API and `@quillet/sdk`
 * have to agree on (spec §4.2).
 *
 * Duplicated rather than shared: the API may not depend on `@quillet/sdk`,
 * because the SDK is generated *from* this API's OpenAPI document and the
 * cycle is not one worth introducing for twelve lines. What holds the two
 * copies together is `test/fixtures/heading-slugs.json`, committed
 * byte-identical in both repositories and asserted by a unit test in each.
 *
 * The input is *whitespace-collapsed plain text* — what `mdastToString` gives
 * for a heading node after `collapse`. The algorithm is the documentation
 * site's own, which is the one already in the world: letters and digits of any
 * script are kept, so a French heading slugs to a French anchor rather than to
 * a transliteration nobody linked to.
 */
export function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    // Everything but letters, digits, whitespace and hyphens is dropped rather
    // than replaced: `Quillet's` is one word, and hyphenating the apostrophe
    // would make it two.
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
  // A heading that is only punctuation has no slug at all, and an empty
  // fragment is a link to the top of the page rather than to the section.
  return slug || 'section'
}

/**
 * One document's headings, in order, with repeats suffixed.
 *
 * The first occurrence is the bare slug, the second `-1`, the third `-2` —
 * document order, because that is the only ordering both ends can agree on
 * without reading each other's minds. A pass over the whole list rather than a
 * per-heading call, because "is this the second Overview" is a question about
 * the document and not about the heading.
 */
export function headingSlugs(texts: string[]): string[] {
  const seen = new Map<string, number>()
  return texts.map((text) => {
    const base = headingSlug(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  })
}
