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
 * The paths a schema marks `translatable: false`, dotted and root-relative.
 *
 * A set rather than a list because the merge asks about one path per key it
 * walks, and a set is the only shape that makes that free.
 */
export type SharedPaths = ReadonlySet<string>

/** No schema in force, or nothing shared: the same answer, allocated once. */
export const NO_SHARED_PATHS: SharedPaths = new Set()

/**
 * The paths whose value falls back as one, dotted and root-relative.
 *
 * A plural field today: its forms are one value in one locale's grammar, so a
 * translation either holds its own plural or inherits the default locale's,
 * never some forms of each.
 */
export type WholePaths = ReadonlySet<string>

/** Nothing that falls back as one: the same answer, allocated once. */
export const NO_WHOLE_PATHS: WholePaths = new Set()

/** Both sets a merge is given, for a caller that works them out together. */
export type MergePaths = { shared: SharedPaths; whole: WholePaths }

/** No schema in force: a merge with neither rule, allocated once. */
export const NO_MERGE_PATHS: MergePaths = { shared: NO_SHARED_PATHS, whole: NO_WHOLE_PATHS }

/** What a translation that holds a shared field is told (§5). */
export const sharedField = (defaultLocale: string): string =>
  `This field is shared across locales; edit it in \`${defaultLocale}\`.`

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
export function deepMergeWithFallbacks(
  base: unknown,
  override: unknown,
  path = '',
  /**
   * The paths the base wins at whatever the override holds (§5).
   *
   * A field marked `translatable: false` exists in the default locale only: a
   * save in another locale is refused for holding one, and a body stored
   * before the flag was set still has to resolve to the base. Not reported in
   * `fallbacks` — it is not untranslated, it is shared, and a translator's
   * "still in English" list must not fill up with fields they cannot edit.
   *
   * Every path in the set is a leaf or a pointer — a `link`, an `image`, a
   * reference — so a shared field inside an object the base does not hold at
   * all is the one case the base cannot win: there is no base object to take it
   * from, and the override's is kept whole as it always is. A save is refused
   * for exactly that body, so only one stored before the flag existed can
   * reach it.
   */
  shared: SharedPaths = NO_SHARED_PATHS,
  /**
   * The paths whose value is taken from one side only.
   *
   * A plural's forms belong to the grammar of the locale that wrote them:
   * `en-US` writes `one` and `other`, `uk-UA` writes `one`, `few`, `many` and
   * `other`, and merging the two form by form would serve a Ukrainian reader
   * an English `other` beside Ukrainian forms. So a translation that holds the
   * field gets its own object as written, and one that leaves it out gets the
   * base's whole and reports the field once. Never inside an array, which
   * merges whole already (`wholePathsOf` drops every wildcard).
   */
  whole: WholePaths = NO_WHOLE_PATHS,
): MergeResult {
  // At a shared path the base is the answer and there is nothing to report.
  // Checked before the two-objects test, because a shared path's value is not
  // always a scalar: a `link`, an `image` and an `x-quillet.ref` are each *one*
  // path whose value is an object, and merging into one of those would produce
  // a link with the base's `href` and the translation's `label`. (A shared
  // group is not this case — the descent names its leaves rather than the
  // object, so each of them is decided on its own.)
  if (path !== '' && shared.has(path)) return { merged: base, fallbacks: [] }

  // At a whole path one side is the answer: the override's when it holds the
  // field at all, and otherwise the base's, as one fallback.
  if (path !== '' && whole.has(path)) {
    return override === undefined
      ? { merged: base, fallbacks: [path] }
      : { merged: override, fallbacks: [] }
  }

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
      shared,
      whole,
    )
    // A shared key the base does not hold is absent rather than `undefined`:
    // the base is the whole answer there, and an `undefined` value would
    // serialise the key away anyway while making the object's shape depend on
    // which locale was asked for.
    if (shared.has(childPath) && !Object.hasOwn(base, key)) continue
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
 * The shared paths an override actually holds, sorted.
 *
 * What a save in a non-default locale is refused for (§5). Refused rather than
 * dropped, so a push never silently loses what a file says and the next diff
 * never argues with it.
 *
 * Sorted because the refusal is a field map a caller reads top to bottom, and
 * a set iterates in the order the schema happened to be walked in.
 */
export function sharedIn(override: unknown, shared: SharedPaths): string[] {
  return [...shared].filter((path) => presentIn(override, path)).sort()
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
 * editor. `sharedIn` asks the same question for the same reason — a translator
 * who blanked a shared field to `''` still wrote it, and the save says so.
 *
 * Array indices are walked, which a shared path never contains (`sharedPathsOf`
 * drops every wildcard, because v1 merges an array whole); a fallback path can,
 * so the walk handles both.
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
