/**
 * Reading and writing one field of a JSON document by its dotted path — the
 * spelling `fallbackPaths` produces, so the two are always talking about the
 * same field.
 *
 * Dots only, with no escape and no array index, because that is the whole
 * vocabulary the inherited-fields panel needs: it offers the paths
 * `fallbackPaths` found, and those never point inside an array (a missing array
 * is one path, never its elements). A document whose own keys contain a dot is
 * the one shape this cannot address; it would need a syntax, and a syntax is
 * worth adding when something asks for it.
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The value at `path`, or `undefined` where nothing on the way there exists. */
export function getAtPath(value: unknown, path: string): unknown {
  let here = value
  for (const segment of path.split('.')) {
    if (!isObject(here)) return undefined
    here = here[segment]
  }
  return here
}

/**
 * A copy of `value` with `next` at `path`, creating the objects on the way.
 *
 * A copy rather than an edit in place: the draft it is called with came out of
 * `JSON.parse`, and the caller re-serialises the result — sharing structure
 * with the parsed default locale would be an invitation to a later mutation
 * reaching across into somebody else's document.
 *
 * Anything standing where an object has to go is replaced. Inserting
 * `hero.subtitle` into a document whose `hero` is a string cannot preserve the
 * string, and refusing would leave the button dead with nothing to say.
 */
export function setAtPath(value: unknown, path: string, next: unknown): unknown {
  const [segment, ...rest] = path.split('.')
  const here = isObject(value) ? { ...value } : {}
  here[segment] = rest.length === 0 ? next : setAtPath(here[segment], rest.join('.'), next)
  return here
}
