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

/**
 * The value at `path`, or `undefined` where nothing on the way there exists.
 *
 * Own fields only: `here[segment]` alone would answer `toString` with a
 * function off `Object.prototype`, and `__proto__` with the prototype itself,
 * for a document that holds neither.
 */
export function getAtPath(value: unknown, path: string): unknown {
  let here = value
  for (const segment of path.split('.')) {
    if (!isObject(here) || !Object.hasOwn(here, segment)) return undefined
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
  // `defineProperty` rather than `here[segment] = …`, for exactly one key:
  // `__proto__`. A plain assignment goes through `Object.prototype`'s
  // accessor, so a literal `"__proto__"` field — which `JSON.parse` accepts
  // and stores as ordinary data — was silently dropped instead of being
  // written. Defining the property never consults the prototype chain, so the
  // field survives as data and nothing is written to `Object.prototype`. The
  // same rule, in the same words, as the API's `merge.ts`.
  Object.defineProperty(here, segment, {
    value: rest.length === 0 ? next : setAtPath(getAtPath(here, segment), rest.join('.'), next),
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return here
}
