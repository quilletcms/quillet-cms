/**
 * The `{{ name }}` placeholders a text holds.
 *
 * The grammar is the read clients' own, unchanged: a name is one or more
 * identifiers joined by dots, with optional whitespace inside the braces, and
 * `\{{` is an escape that names nothing. The API and the clients have to agree
 * on it exactly — a placeholder this file counts and a client does not fill
 * would reach a reader as literal braces.
 */

/** What one placeholder name looks like: `count`, `user.name`. */
export const PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/

/**
 * The longest placeholder name a schema may declare.
 *
 * `user.address.city` is seventeen; a name past sixty-four is not a name a
 * translator can carry across, and every refusal repeats the declared list, so
 * an unbounded name would make each one of those answers as large as it is.
 */
export const MAX_PLACEHOLDER_NAME_LENGTH = 64

/**
 * One placeholder or one escape, anywhere in a text.
 *
 * The escape is an alternative of the same expression rather than a check
 * beforehand, so it is consumed where it stands: in `\{{ name }}` the scan
 * moves past `\{{` and never sees an opening `{{` there. Linear in the length
 * of the text, so the 64 KB string budget is the only bound it needs.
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
  `Use exactly these placeholders: ${declared.map((name) => `{{ ${name} }}`).join(', ')}.`

/**
 * Whether a text holds exactly the `wanted` placeholders.
 *
 * Exactly as a set: each wanted name at least once, in any order and any
 * number of times, and nothing else.
 */
export function holdsExactly(text: string, wanted: ReadonlySet<string>): boolean {
  const found = placeholdersIn(text)
  return found.length === wanted.size && found.every((name) => wanted.has(name))
}

/**
 * What a text that does not hold exactly the declared placeholders is told.
 *
 * One sentence for a name missing and a name too many, naming the whole
 * declared list in its declared order — whichever way the text is wrong, that
 * list is what it has to match. It depends on the declaration alone, so a
 * caller checking many values against one declaration builds it once.
 */
export const placeholderSentence = (declared: readonly string[]): string =>
  declared.length === 0 ? NO_PLACEHOLDERS : placeholdersDiffer(declared)

/** Why a text does not hold exactly the declared placeholders, or `null`. */
export function placeholderProblem(text: string, declared: readonly string[]): string | null {
  return holdsExactly(text, new Set(declared)) ? null : placeholderSentence(declared)
}
