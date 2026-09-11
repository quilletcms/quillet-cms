import type { FieldErrors } from '../common/errors/field-error'

/**
 * What a merge produced, and which of its fields did not come from the
 * override.
 *
 * The fallback paths travel with the merged value rather than being derivable
 * from it, because once the two bodies are one object there is nothing left in
 * it to say which locale each field came from — and that is exactly what a
 * translator's "still in English" list is made of.
 */
export type MergeResult = { merged: unknown; fallbacks: string[] }

/**
 * Whether `value` is a JSON object, as opposed to an array, a null or a scalar.
 *
 * Arrays are excluded on purpose: merging them element by element would make a
 * translation that shortens a list impossible to express, because the removed
 * tail would come back from the base. Class instances are excluded because a
 * document body is parsed JSON — anything with a prototype of its own arrived
 * from somewhere this function does not describe, and treating it as a bag of
 * fields would quietly reshape it.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * The override's fields, with the base filling in whatever the override does
 * not say.
 *
 * This is the whole of locale fallback for a `json` document: `base` is the
 * default locale's body, `override` is the requested locale's, and the result
 * is the page a reader gets — mostly translated, with the untranslated fields
 * still legible rather than missing. `fallbacks` names those fields by dotted
 * path, so the delivery response can say which parts of a page are not in the
 * language that was asked for.
 *
 * Only `undefined` or an absent key counts as missing. An empty string and a
 * `null` are both decisions a translator made: merging over them would make a
 * field impossible to blank out in one locale, and the symptom would be English
 * copy reappearing in a place somebody had deliberately cleared.
 *
 * An object the override omits entirely is reported as one path rather than one
 * per leaf beneath it — `hero`, not `hero.title` and `hero.sub`. The field that
 * is untranslated is `hero`; enumerating its interior would describe the shape
 * of the base rather than what the translator has left to do.
 *
 * Neither argument is written to. The two bodies are the `content` of Mongoose
 * documents that may outlive the call, and merging in place would leave one
 * locale's copy inside the other's version.
 */
export function deepMergeWithFallbacks(base: unknown, override: unknown, path = ''): MergeResult {
  // Two things that are not both objects have nothing to merge: the override
  // wins outright, which is also how a `json` field whose shape changed between
  // locales resolves — the translator's shape, not a hybrid of the two.
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return {
      merged: override === undefined ? base : override,
      // A top-level `undefined` override has no path to report it under, and
      // whole-document fallback is the caller's word (`*`) rather than this
      // one's.
      fallbacks: override === undefined && path ? [path] : [],
    }
  }

  const merged: Record<string, unknown> = {}
  const fallbacks: string[] = []
  // Base first, then whatever the override adds: a field the translator
  // invented is theirs to keep, and dropping it would silently discard content.
  for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
    const childPath = path ? `${path}.${key}` : key
    // `Object.hasOwn` rather than `in`, and the reads go through it too: `in`
    // is true for `toString` on any object at all, so a body with a field of
    // that name would merge against `Object.prototype` and put a function where
    // the translation should be.
    const child = deepMergeWithFallbacks(
      Object.hasOwn(base, key) ? base[key] : undefined,
      Object.hasOwn(override, key) ? override[key] : undefined,
      childPath,
    )
    // `defineProperty` rather than `merged[key] = …`, for exactly one key:
    // `__proto__`. A plain assignment goes through `Object.prototype`'s
    // accessor, so a literal `"__proto__"` field — which `JSON.parse` accepts
    // and stores as ordinary data — would be silently dropped from the merged
    // body instead of being served. Defining the property never consults the
    // prototype chain, so the field survives as data and nothing is written to
    // `Object.prototype`. (Building `merged` with `Object.create(null)` and
    // copying it out with `Object.assign` does *not* work: the copy assigns,
    // and the assignment hits the same accessor.)
    Object.defineProperty(merged, key, {
      value: child.merged,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    fallbacks.push(...child.fallbacks)
  }
  return { merged, fallbacks }
}

/**
 * The same field map, with every failure the override did not cause worded so
 * it says where the value would have come from.
 *
 * A translation is measured against the merge a reader receives, so a schema
 * can refuse it for a field the translator has no input for: `required` names a
 * property that is in neither body, and a field only the default locale carries
 * fails on the default locale's content. "Missing `title`." under an editor
 * showing no `title` is the shape of a support ticket — and the fix is in
 * another locale, which is the one thing the message has to say.
 *
 * `fallbacks` is what the merge already recorded, and a path absent from the
 * override is the case it cannot record: the merge only reports fields it saw,
 * and a property neither body holds was never walked. Both mean the same thing
 * to a reader, so both are attributed.
 *
 * `null` fallbacks means nothing was resolved — the default locale's own save —
 * and the map is returned untouched. Only `content.…` keys are reworded: a
 * root-level refusal (`content`, `_form`) is about the body as a whole and has
 * no field to attribute.
 */
export function attributeFallbacks(
  fields: FieldErrors,
  override: unknown,
  fallbacks: readonly string[] | null,
  defaultLocale: string,
): FieldErrors {
  if (fallbacks === null) return fields

  const attributed: FieldErrors = {}
  for (const [field, message] of Object.entries(fields)) {
    const path = bodyPathOf(field)
    attributed[field] =
      path === null || (!coveredBy(fallbacks, path) && presentIn(override, path))
        ? message
        : `Inherited from ${defaultLocale}: ${message}`
  }
  return attributed
}

/** A `content.faq.2.answer` key as the path into the body, or `null` for the root. */
function bodyPathOf(field: string): string | null {
  return field.startsWith(CONTENT_PREFIX) ? field.slice(CONTENT_PREFIX.length) : null
}

const CONTENT_PREFIX = 'content.'

/**
 * Whether a fallback path covers this one.
 *
 * A prefix counts: an object the override omits entirely is reported as one
 * path (`hero`), so every failure inside it — `hero.title` — is inherited too.
 */
function coveredBy(fallbacks: readonly string[], path: string): boolean {
  return fallbacks.some((fallback) => path === fallback || path.startsWith(`${fallback}.`))
}

/**
 * Whether the override actually holds this path.
 *
 * `Object.hasOwn` rather than a truthiness test, for the reason the merge gives:
 * a field the translator deliberately blanked to `''` or `null` is theirs, and
 * attributing its failure to another locale would send them to the wrong
 * editor.
 */
function presentIn(override: unknown, path: string): boolean {
  let node = override
  for (const segment of path.split('.')) {
    if (Array.isArray(node)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= node.length) return false
      node = node[index]
      continue
    }
    if (!isPlainObject(node) || !Object.hasOwn(node, segment)) return false
    node = node[segment]
  }
  return true
}
