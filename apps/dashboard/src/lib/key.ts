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
 * `_index` is the one segment that breaks the leading-character rule, and only
 * at the end: `docs/_index` is a folder's settings, `docs/_index/intro` is a
 * document trying to live inside a settings file.
 */
export function isValidKey(key: string): boolean {
  if (key.length === 0 || key.length > MAX_LENGTH) return false
  if (key.startsWith('/') || key.endsWith('/')) return false

  const segments = key.split('/')
  if (segments.length > MAX_DEPTH) return false

  return segments.every((segment, index) =>
    segment === INDEX_SEGMENT ? index === segments.length - 1 : SEGMENT.test(segment),
  )
}

/**
 * Whether a `?prefix=` names a folder: either the root, or a key-shaped path
 * with the trailing slash that makes it a folder rather than a document.
 */
export function isValidPrefix(prefix: string): boolean {
  return prefix === '' || (prefix.endsWith('/') && isValidKey(prefix.slice(0, -1)))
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
