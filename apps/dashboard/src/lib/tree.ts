import { encodeKey } from '@/api/encode'
import { INDEX_SEGMENT, LAKES_SEGMENT, SCHEMAS_SEGMENT, SINGLETONS_SEGMENT } from './key'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** A folder, derived from the keys under it — the API stores no such row. */
export interface TreeFolder {
  /** Slash-terminated, so it can be handed straight back as a `?prefix=`. */
  path: string
  name: string
  /** How many documents live under it, at any depth, counted once per key. */
  count: number
}

/** One document, with its locale set collapsed into a single row. */
export interface TreeDocument extends DocumentView {
  locales: string[]
}

/**
 * One level of the tree: the direct children of `prefix`.
 *
 * A listing is flat — the API has folders only as a shape its keys happen to
 * make — so the tree is derived here rather than fetched. Deriving it from the
 * whole subtree under `prefix` (which is what the listing returns) is also what
 * makes a folder's count honest: a folder that is empty at this level but holds
 * ten documents two levels down still says ten.
 *
 * Locale rows collapse: `landing/hero` in `en` and `de` is one document that
 * exists in two locales, not two things to click. The row kept is the first one
 * the listing offered, which is the key's lowest locale — the listing is sorted
 * by key then locale — so the `order` and `title` shown are stable.
 *
 * Pure, and therefore blind to `_index`: folder ordering by its `order` needs a
 * request per folder and is applied by the component once those resolve.
 */
export function buildTree(
  items: DocumentView[],
  prefix: string,
): { folders: TreeFolder[]; documents: TreeDocument[] } {
  const folders = new Map<string, TreeFolder>()
  // Per folder, the keys already counted: a document in three locales is three
  // rows in the listing and one document in the folder it belongs to.
  const counted = new Map<string, Set<string>>()
  const documents = new Map<string, TreeDocument>()

  for (const item of items) {
    if (!item.key.startsWith(prefix)) continue
    const rest = item.key.slice(prefix.length)
    const slash = rest.indexOf('/')

    if (slash >= 0) {
      const name = rest.slice(0, slash)
      const path = `${prefix}${name}/`
      const keys = counted.get(path) ?? new Set<string>()
      keys.add(item.key)
      counted.set(path, keys)
      folders.set(path, { path, name, count: keys.size })
      continue
    }

    // A folder's settings are not content: the API already filters them out of
    // a listing, and this keeps a hand-assembled list honest too.
    if (rest === INDEX_SEGMENT) continue

    const existing = documents.get(item.key)
    if (existing) existing.locales = [...existing.locales, item.locale].sort()
    else documents.set(item.key, { ...item, locales: [item.locale] })
  }

  return {
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)),
    documents: [...documents.values()].sort(
      (a, b) => a.order - b.order || a.key.localeCompare(b.key),
    ),
  }
}

/**
 * Whether this folder is one the API reserves.
 *
 * `_schemas/` and `_singletons/` — the two holes in the key grammar, and the
 * two folders nobody puts a document in by hand. Both sort first in the tree,
 * so the folders somebody made are not below the ones the system did, and both
 * are left out of the Folder list a new instance is created into: a document
 * created there would be refused by the key rule or bound by the singleton
 * rule, and a dialog that offers a refusal is a dialog that wasted a round
 * trip.
 *
 * `startsWith` rather than equality, because `_schemas/a/b` is a key the
 * grammar accepts: the folder `_schemas/a/` is as reserved as its root, and a
 * predicate that said otherwise would offer it.
 *
 * `_lakes/` is the third (data lakes spec §5.3): a lake is structure with a
 * screen of its own, so it is neither counted as content nor a folder a new
 * instance could be created into.
 */
export function isReservedFolder(prefix: string): boolean {
  return (
    prefix.startsWith(`${SCHEMAS_SEGMENT}/`) ||
    prefix.startsWith(`${SINGLETONS_SEGMENT}/`) ||
    prefix.startsWith(`${LAKES_SEGMENT}/`)
  )
}

/** The last segment of a key: what the document is called inside its folder. */
export function leafName(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1)
}

/** The folder that contains `prefix`; the root contains itself. */
export function parentPrefix(prefix: string): string {
  const trimmed = prefix.replace(/\/$/, '')
  const slash = trimmed.lastIndexOf('/')
  return slash < 0 ? '' : trimmed.slice(0, slash + 1)
}

/**
 * Every folder on the way down to `prefix`, each with the `?prefix=` that opens
 * it. What a breadcrumb below the project is made of.
 */
export function prefixSegments(prefix: string): { name: string; prefix: string }[] {
  if (prefix === '') return []
  const names = prefix.replace(/\/$/, '').split('/')
  return names.map((name, index) => ({ name, prefix: `${names.slice(0, index + 1).join('/')}/` }))
}

/**
 * The search a document's address carries.
 *
 * `prefix` is not decoration: it is the folder the tree, the breadcrumb and the
 * summary are all showing, so a link to a document that dropped it would fold
 * the tree back to the root the moment somebody opened one. It is always the
 * document's own folder — `folderOf(key)` — so the two answers cannot disagree.
 */
export interface DocumentSearch {
  env: string | undefined
  locale?: string
  prefix: string
}

/**
 * Where a document is edited, without its search.
 *
 * Built as a string rather than as a typed `to` because the editor route is
 * Task 7's to add: `to` is checked against the route tree, and a route that
 * does not exist yet cannot be named that way. The router accepts a fully built
 * path and still navigates client-side, so these links keep working the moment
 * that route lands.
 */
export function documentPath(slug: string, key: string): string {
  return `/p/${slug}/content/${encodeKey(key)}`
}

/**
 * Where a component is built, without its search.
 *
 * A string rather than a typed `to` for the same reason `documentPath` is: the
 * name is a path segment that has to be encoded, and the callers that use this
 * are handing it to `navigate` rather than to a `<Link>`. The router accepts a
 * fully built path and still navigates client-side.
 */
export function componentPath(slug: string, name: string): string {
  return `/p/${slug}/components/${encodeURIComponent(name)}`
}
