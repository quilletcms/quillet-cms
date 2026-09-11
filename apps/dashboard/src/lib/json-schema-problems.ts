import type { OutputUnit } from '@cfworker/json-schema'

/**
 * What `@cfworker/json-schema` says, in the terms the dashboard says things in.
 *
 * Two screens read that library's output — the New schema dialog, which checks
 * a schema against the specification, and the JSON view, which checks a body
 * against its schema — and they need the same three things from it: one row per
 * mistake rather than one per failed branch, a sentence rather than a debug
 * string, and the small pieces of grammar that turn a keyword into English.
 *
 * Here rather than in either of them because the roll-up rule in particular is
 * a subtle invariant: it is the only thing between a reader and a list full of
 * `Invalid value.` rows, and two copies of it in sibling files is how it drifts.
 */

/**
 * As many failing fields as one list names, which is the API's own cap
 * (`MAX_FIELDS` in `apps/api/src/schemas/validate.ts`).
 *
 * Here rather than beside either reader because both of them need it: a body
 * refused fifty ways and a schema that is not one produce lists nobody reads to
 * the end, and the second of them is re-derived on every keystroke.
 */
export const MAX_PROBLEMS = 50

/** One thing wrong, and where: the path it is about and what to say about it. */
export interface Problem {
  /**
   * A dotted path — `content.faq.2.answer` in a body, `properties.title.type`
   * in a schema — spelled the way the API keys its 422 `fields`, so a problem
   * found in the browser and one the server answered with can share a list.
   */
  path: string
  message: string
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `object` → `an object`, so a sentence reads as one. */
export function article(word: string): string {
  return `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`
}

/** `"object", "boolean"` → `['object', 'boolean']`. */
export function quotedIn(message: string): string[] {
  return [...message.matchAll(/"([^"]*)"/g)].map((match) => match[1])
}

/** `["a","b"]` out of the tail of a message, or `null` if it is not there. */
export function listIn(message: string): string[] | null {
  const found = /\[.*\]/.exec(message)
  if (!found) return null
  try {
    const parsed: unknown = JSON.parse(found[0])
    return Array.isArray(parsed) ? parsed.map((value) => String(value)) : null
  } catch {
    return null
  }
}

/**
 * The failures that are about something, with the summaries of them dropped.
 *
 * The library's output is a tree flattened into a list: one wrong property
 * arrives as `properties` saying a property did not match, then the `$ref` under
 * it, then the keyword that actually disagreed with the value — and only the
 * last one names a field. A summary is exactly a unit whose keyword location is
 * a prefix of a deeper one about the same part of the instance, so that is what
 * gets dropped.
 *
 * The instance location has to match too, and by whole segments: two different
 * properties can fail under the same keyword location and neither is the
 * other's summary, and `#/properties/a` is not an ancestor of
 * `#/properties/ab`.
 *
 * `additionalProperties: false` survives this, and must. The library reports the
 * refusal itself and then a second unit for the `false` schema whose keyword
 * location it sets to the *instance* location rather than to anything under
 * `additionalProperties` — so the wrapper is not a summary of it, and the
 * wrapper is the one that knows the property's name. With a *schema* for
 * `additionalProperties` the sub-errors are located under the keyword as usual,
 * and the wrapper — which would have called a wrongly-typed value an unknown
 * field — is dropped.
 */
export function withoutRollups(errors: OutputUnit[]): OutputUnit[] {
  return errors.filter((error) => !errors.some((other) => summarises(error, other)))
}

/** Whether `outer` was reported only because `inner` was. */
function summarises(outer: OutputUnit, inner: OutputUnit): boolean {
  return (
    inner.keywordLocation.startsWith(`${outer.keywordLocation}/`) &&
    (inner.instanceLocation === outer.instanceLocation ||
      inner.instanceLocation.startsWith(`${outer.instanceLocation}/`))
  )
}
