/**
 * The grammar, which is narrower than a key's: a component's name becomes a
 * TypeScript interface in the generated `.d.ts`, so dots and underscores —
 * legal in a key — would have to be mangled on the way there. Character for
 * character `SCHEMA_NAME_PATTERN` in `apps/api/src/schemas/schema-key.ts`, so
 * being told twice is not being told two different things.
 */
export const NAME = /^[a-z0-9][a-z0-9-]*$/

export const NAME_MESSAGE = 'Use lowercase letters, digits and dashes — landing-hero.'

export const NAME_TAKEN_MESSAGE = 'A component with this name already exists in this environment.'

/**
 * The names the API refuses whatever the grammar says, because the generated
 * module already uses them (§8.7, §3.9).
 *
 * Said here rather than left to the 422 for the newer ones — `link` and
 * `lakes`, which nobody would guess — and for the four that were always reserved,
 * because a round trip buys nothing. The *casing* rule is deliberately not
 * mirrored: only the server knows for certain that `faq-item` and `faqItem`
 * generate the same interface, so that one stays a 422 and lands under the
 * same field.
 *
 * Shared by New component and Duplicate, so a name refused in one is refused
 * in the other with the same sentence.
 */
export const RESERVED: Record<string, string> = {
  ref: '`ref` is reserved for the generated types.',
  schemas: '`schemas` is reserved for the generated types.',
  asset: '`asset` is reserved for the generated types.',
  'resolved-asset': '`resolved-asset` is reserved for the generated types.',
  link: '`link` is reserved for the generated types.',
  // The generated file's map of data lakes (design §7): a component called
  // `lakes` would declare the same `Lakes` interface a second time.
  lakes: '`lakes` is reserved for the generated types.',
}
