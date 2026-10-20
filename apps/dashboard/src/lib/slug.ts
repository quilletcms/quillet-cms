/**
 * A project's slug, guessed from its name so the person does not have to type
 * the same thing twice (§5.4).
 *
 * Only a suggestion: the create form still validates whatever ends up in the
 * field, and the API is still the one that decides a slug is free.
 */

/** The longest slug the API accepts. */
export const SLUG_MAX = 64

/**
 * The name, lowercased, with its accents folded away and every run of anything
 * else made into one hyphen.
 *
 * Folding (`NFKD` and then dropping the combining marks) is what keeps "Café"
 * as `cafe` rather than `caf`. A name in a script with no ASCII spelling derives
 * to nothing, and an empty slug is the honest answer — the form then asks for
 * one rather than inventing it. Trailing hyphens are trimmed again after the
 * cut, because cutting can land just after a space.
 */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '')
}
