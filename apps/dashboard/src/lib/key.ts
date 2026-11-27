/**
 * The API's key grammar, spelled a second time so a mistake is caught while the
 * person is still looking at the field.
 *
 * The server is the only authority — `apps/api/src/documents/key.util.ts` is
 * where a key is really decided to be legal — but a dialog that has to ask
 * before it can say "no" makes the person wait for a round trip to learn they
 * typed a capital letter. Both say the same thing, so being told twice is not
 * being told two different things.
 */

/**
 * A single segment: lowercase alphanumerics, dots, dashes and underscores, and
 * it must *start* with an alphanumeric.
 *
 * The leading-character rule is what rejects `.`, `..`, `.hidden` and
 * `_private` without a special case for any of them — a key that escapes its
 * folder cannot be spelled at all, rather than being filtered out afterwards.
 */
const SEGMENT = /^[a-z0-9][a-z0-9._-]*$/

/** The reserved final segment that holds a folder's own settings. */
export const INDEX_SEGMENT = '_index'

/**
 * The reserved top-level folder that holds an environment's schemas.
 *
 * The second hole in the grammar above, and the API's own
 * (`SCHEMAS_SEGMENT` in `apps/api/src/documents/key.util.ts`): `SEGMENT` exists
 * to make a leading underscore unspellable, and the two segments that carry one
 * are both reserved.
 */
export const SCHEMAS_SEGMENT = '_schemas'

/**
 * The reserved top-level folder that holds each singleton component's one
 * instance (§6.6).
 *
 * Unlike `_schemas`, it is *content*: delivery serves `_singletons/settings`
 * and lists the folder like any other, which is how a site reads its settings.
 * What it shares with `_schemas` is the grammar hole — a segment may not start
 * with an underscore, so both have to be named — and, unlike `_schemas`, a key
 * under it is exactly one segment deep, because a singleton is one document.
 */
export const SINGLETONS_SEGMENT = '_singletons'

/**
 * The reserved top-level folder that holds each data lake (design §5.2).
 *
 * Like `_schemas`, a lake is *structure*, not content: its body is a map of
 * field names to references, delivery never serves it under `content/`, and
 * the tree and the content index leave it out because it has a screen of its
 * own. Like `_singletons`, a key under it is exactly one segment deep — a lake
 * is one document, and its name is that segment.
 */
export const LAKES_SEGMENT = '_lakes'

/** Keys become file paths in the CLI's working copy; the API stops at 512. */
const MAX_LENGTH = 512

/** The deepest a key may nest, because settings are inherited per ancestor. */
const MAX_DEPTH = 16

/** What to say under a key input the grammar rejected. */
export const KEY_MESSAGE =
  'Use lowercase letters, numbers, dots, dashes and underscores, in slash-separated segments — docs/getting-started.'

/**
 * What to say under a key input that names a document already in this
 * environment.
 *
 * The API's `PUT` is an upsert with no opinion about this: writing to a key
 * that exists replaces its head rather than refusing, so "create" on an
 * occupied key blanks a document and "rename" onto one destroys it and deletes
 * the original. The dashboard has to be the one that says no.
 */
export const KEY_TAKEN_MESSAGE = 'A document with this key already exists in this environment.'

/**
 * What to say under a key input while the guard above cannot be applied.
 *
 * The taken-key check is a check against a listing, so it is only a check while
 * that listing is loaded. When it failed, the honest answer is that Quillet does
 * not know whether the key is free — not that it is.
 */
export const KEYS_UNCHECKED_MESSAGE = "Couldn't check existing keys — try again."

/**
 * Whether the API would accept this key.
 *
 * Two segments break the leading-character rule, each in one place only.
 * `_index` is a folder's settings and comes last: `docs/_index` is settings,
 * `docs/_index/intro` is a document trying to live inside a settings file.
 * `_schemas` is the reserved root folder and never comes last: `_schemas/hero`
 * is a schema, `_schemas` on its own is the folder rather than anything in it.
 */
export function isValidKey(key: string): boolean {
  if (key.length === 0 || key.length > MAX_LENGTH) return false
  if (key.startsWith('/') || key.endsWith('/')) return false

  const segments = key.split('/')
  if (segments.length > MAX_DEPTH) return false
  // A singleton is one document, so its folder is exactly one deep: the
  // grammar below would otherwise accept `_singletons/site/settings` as a
  // nested key, and the API has no such place to put it.
  if (segments[0] === SINGLETONS_SEGMENT && segments.length !== 2) return false
  // The same for a lake, which is one document named by its one segment.
  if (segments[0] === LAKES_SEGMENT && segments.length !== 2) return false

  return segments.every((segment, index) =>
    isValidSegment(segment, index, index === segments.length - 1),
  )
}

/**
 * One segment, given where it sits.
 *
 * `last` is not "the last segment of the string" but "the name of a document":
 * a folder path has no such segment, which is the whole difference between
 * `_schemas/` — a place somebody can open — and `_schemas`, which the API
 * refuses as a key because a document called that would be a schema folder
 * nothing could ever be stored in.
 */
function isValidSegment(segment: string, index: number, last: boolean): boolean {
  if (segment === INDEX_SEGMENT) return last
  if (segment === SCHEMAS_SEGMENT) return index === 0 && !last
  if (segment === SINGLETONS_SEGMENT) return index === 0 && !last
  if (segment === LAKES_SEGMENT) return index === 0 && !last
  return SEGMENT.test(segment)
}

/**
 * Whether this key is a folder's own settings.
 *
 * The reserved segment comes *last* and only there — `docs/_index` is settings
 * and `docs/_index/intro` is not a key at all — so a document that merely has
 * the word inside it is not one of these.
 *
 * Here rather than at each call site because it is a rule about the API's key
 * grammar rather than about any one screen: settings are a body with rules in
 * it, and the several places that have to treat them differently from content
 * should all be asking the same question.
 */
export function isIndexKey(key: string): boolean {
  return key.split('/').at(-1) === INDEX_SEGMENT && isValidKey(key)
}

/**
 * Whether this key is a schema.
 *
 * The mirror of the rule above: `_schemas` comes *first* and never last, so
 * `_schemas/hero` is a schema, `_schemas` is the folder rather than anything in
 * it, and `docs/_schemas/hero` is a key the API refuses.
 */
export function isSchemaKey(key: string): boolean {
  const segments = key.split('/')
  return segments[0] === SCHEMAS_SEGMENT && segments.length > 1 && isValidKey(key)
}

/**
 * Whether this key holds the one instance of a singleton component.
 *
 * The reserved folder comes first, and exactly one segment follows it: the key
 * *is* the binding (§8.6), so `_singletons/settings` is `settings`'s instance
 * and there is nowhere deeper for a second one to be.
 */
export function isSingletonKey(key: string): boolean {
  const segments = key.split('/')
  return segments[0] === SINGLETONS_SEGMENT && segments.length === 2 && isValidKey(key)
}

/** Where the one instance of the singleton component `name` lives. */
export function singletonKeyOf(name: string): string {
  return `${SINGLETONS_SEGMENT}/${name}`
}

/**
 * Whether this key sits directly under `_lakes/`: a lake, or the folder's own
 * `_index` settings.
 *
 * Deliberately both, because it is what every "not content" filter asks
 * (spec §5.3) and neither is content. It is *not* "is this a lake":
 * `_lakes/_index` is folder settings, as the API stores it, and the question
 * "is this a lake" is `lakeNameOf(key) !== null`.
 */
export function isLakeKey(key: string): boolean {
  const segments = key.split('/')
  return segments[0] === LAKES_SEGMENT && segments.length === 2 && isValidKey(key)
}

/** Where the data lake `name` lives. */
export function lakeKeyOf(name: string): string {
  return `${LAKES_SEGMENT}/${name}`
}

/**
 * The name of the data lake this key is, or `null` for any other key —
 * `_lakes/_index` among them, which is the folder's settings and not a lake
 * called `_index` (the API's `lakeNameOf` says the same).
 */
export function lakeNameOf(key: string): string | null {
  if (!isLakeKey(key)) return null
  const name = key.slice(LAKES_SEGMENT.length + 1)
  return isValidLakeName(name) ? name : null
}

/**
 * Whether `name` could name a data lake: one key segment, and short enough
 * that the whole key stays inside the API's limit.
 *
 * Asked of the name rather than of `lakeKeyOf(name)`, because `isValidKey`
 * would also accept a name that carries a slash as long as each piece were a
 * segment — and the one-segment rule above would then refuse it with no word
 * about why.
 */
export function isValidLakeName(name: string): boolean {
  return SEGMENT.test(name) && lakeKeyOf(name).length <= MAX_LENGTH
}

/**
 * Whether this key is a copy: something delivery serves under `content/`, and
 * so something a lake may point at (design §5.2, rule 7).
 *
 * Every legal key but the three that are not content — a folder's settings,
 * a schema and a lake. A singleton's instance is a copy like any other.
 */
export function isCopyKey(key: string): boolean {
  return isValidKey(key) && !isIndexKey(key) && !isSchemaKey(key) && !isLakeKey(key)
}

/**
 * Whether a `?prefix=` names a folder: either the root, or a path of folder
 * segments with the trailing slash that makes it one rather than a document.
 *
 * Not `isValidKey` of the path with its slash removed, which is what this used
 * to be: `_schemas/` is a folder anybody can open and `_schemas` is not a key
 * anybody can write, so the two questions have different answers.
 */
export function isValidPrefix(prefix: string): boolean {
  if (prefix === '') return true
  if (!prefix.endsWith('/') || prefix.length > MAX_LENGTH) return false

  const segments = prefix.slice(0, -1).split('/')
  if (segments.length > MAX_DEPTH) return false

  return segments.every((segment, index) => isValidSegment(segment, index, false))
}

/**
 * The folder a key lives in, spelled the way a `?prefix=` is: slash-terminated,
 * and `''` for a key that sits at the root.
 *
 * A document's key already says where it belongs, so opening one never has to
 * be told which folder to show — which is what keeps a link to a document a
 * link to a *place* rather than a way of collapsing the tree to the root.
 */
export function folderOf(key: string): string {
  const slash = key.lastIndexOf('/')
  return slash < 0 ? '' : key.slice(0, slash + 1)
}
