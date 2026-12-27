/**
 * The `{{ name }}` placeholders a text holds, and the rule a template field and
 * each form of a plural field are held to.
 *
 * Copied from two API files deliberately rather than imported: the dashboard
 * cannot import from the API workspace. `apps/api/src/schemas/placeholders.ts`
 * gives the grammar, the name bound and the rule; `apps/api/src/schemas/x-quillet.ts`
 * gives `MAX_PLACEHOLDERS`, `PLACEHOLDER_NAME_INVALID` and `placeholdersAtMost`
 * (and `listedTwice` is `meta-validation.ts`'s). The grammar is the read
 * clients' own, unchanged — a name is one or more identifiers joined by dots,
 * with optional whitespace inside the braces, and `\{{` is an escape that
 * names nothing. Where the copies drift the API is right: this one only
 * says before the save what the save would answer.
 */

/** What one placeholder name looks like: `count`, `user.name`. */
export const PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/

/** The longest placeholder name a schema may declare. */
export const MAX_PLACEHOLDER_NAME_LENGTH = 64

/** How many placeholders one template or plural field may declare. */
export const MAX_PLACEHOLDERS = 20

/** What a placeholder that is not a name is told. */
export const PLACEHOLDER_NAME_INVALID = 'A placeholder is a name such as count or user.name.'

/** What a list of placeholders past the bound is told. */
export const placeholdersAtMost = (count: number): string => `List at most ${count} placeholders.`

/** What a placeholder declared twice is told — the API's `listedTwice`. */
export const placeholderListedTwice = (name: string): string => `"${name}" is listed twice.`

/**
 * One placeholder or one escape, anywhere in a text.
 *
 * The escape is an alternative of the same expression, so it is consumed where
 * it stands: in `\{{ name }}` the scan moves past `\{{` and never sees an
 * opening `{{` there.
 */
const PLACEHOLDER = /\\\{\{|\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}/g

/** The distinct names a text holds, in the order it first names each. */
export function placeholdersIn(text: string): string[] {
  const names = new Set<string>()
  for (const match of text.matchAll(PLACEHOLDER)) {
    // An escape matches with no group: it is text, not a placeholder.
    if (match[1] !== undefined) names.add(match[1])
  }
  return [...names]
}

/** What a template field that declares no placeholders is told. */
export const NO_PLACEHOLDERS = 'This text takes no placeholders.'

/** What a text whose placeholders differ from the declared ones is told. */
export const placeholdersDiffer = (declared: readonly string[]): string =>
  `Use exactly these placeholders: ${declared.map(placeholderToken).join(', ')}.`

/** A name as it is written into a text: `{{ name }}`. */
export const placeholderToken = (name: string): string => `{{ ${name} }}`

/**
 * Whether a text holds exactly the `wanted` placeholders: each at least once,
 * in any order and any number of times, and nothing else.
 */
export function holdsExactly(text: string, wanted: ReadonlySet<string>): boolean {
  const found = placeholdersIn(text)
  return found.length === wanted.size && found.every((name) => wanted.has(name))
}

/** The one sentence a wrong text is told, which depends on the declaration alone. */
export const placeholderSentence = (declared: readonly string[]): string =>
  declared.length === 0 ? NO_PLACEHOLDERS : placeholdersDiffer(declared)

/** Why a text does not hold exactly the declared placeholders, or `null`. */
export function placeholderProblem(text: string, declared: readonly string[]): string | null {
  return holdsExactly(text, new Set(declared)) ? null : placeholderSentence(declared)
}

/**
 * Why one more name cannot join a declared list, or `null` when it can.
 *
 * The schema gate's rules in its own words, asked one name at a time because
 * the builder's list is added to one name at a time: a name the grammar does
 * not read or longer than the bound, a name already listed, a list already
 * full.
 */
export function placeholderNameProblem(name: string, declared: readonly string[]): string | null {
  if (name.length > MAX_PLACEHOLDER_NAME_LENGTH || !PLACEHOLDER_NAME.test(name)) {
    return PLACEHOLDER_NAME_INVALID
  }
  if (declared.includes(name)) return placeholderListedTwice(name)
  if (declared.length >= MAX_PLACEHOLDERS) return placeholdersAtMost(MAX_PLACEHOLDERS)
  return null
}
