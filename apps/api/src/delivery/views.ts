import type { FolderSettings } from '../documents/folder-settings'
import type { ResolvedAssetReference } from '../documents/resolved'

/**
 * One live document as a navigation entry: everything needed to draw a link,
 * and nothing that would let a reader reconstruct the body.
 *
 * `content` is deliberately absent — a menu of a hundred pages would otherwise
 * carry a hundred bodies — and so is every internal id. `locale` is the locale
 * the item *resolved* to, which is the one thing a caller cannot work out for
 * itself: asking for `de` and receiving an item marked `en` is how a client
 * knows that page is not translated yet.
 */
export type DeliveryItemView = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  /**
   * The schema this item's body conforms to — the document's own or the one its
   * folder defaults to — and `null` when nothing binds it.
   */
  schema: string | null
  version: number
  /**
   * ISO 8601, so a cached listing and a fresh one are byte-identical — and
   * `null` in a preview listing of a version that has never gone live.
   */
  publishedAt: string | null
  /** The hash of this locale's body as listed, not of a merge. */
  contentHash: string
}

/**
 * What a folder's published `_index` says about it: the fields, without the
 * path.
 *
 * Shared by `DeliveryFolderView` — which adds the `path`, because a folder in a
 * list has to be identified — and by the listing's own `folder`, where the path
 * is the `prefix` the caller asked for and repeating it would be a second
 * spelling of one thing.
 */
export type DeliveryFolderMeta = {
  /** `null` when the folder has no published `_index` in the default locale. */
  title: string | null
  description: string | null
  order: number | null
}

/** One folder under the prefix, as its published `_index` describes it. */
export type DeliveryFolderView = DeliveryFolderMeta & {
  /** Slash-terminated, and always below the requested prefix. */
  path: string
}

/** What `GET /list` answers. */
export type DeliveryListView = {
  prefix: string
  /** The locale that was asked for, not the one each item resolved to. */
  locale: string
  /**
   * The prefix's *own* `_index`, or `null` when it has no published one.
   *
   * `folders[]` describes what is below the prefix and never the prefix itself,
   * so a client rendering `docs/` had the titles of every child folder and no
   * name for the page it was on. The rows were already loaded — the `_index` of
   * the listed folder is in the same key range as everything under it — and
   * thrown away.
   *
   * Unlike an item's `schema`, this follows `at`: it is read from the same
   * published set the items are, so a pinned listing is named by the `_index`
   * that was live at the instant rather than by the one live now.
   */
  folder: DeliveryFolderMeta | null
  folders: DeliveryFolderView[]
  items: DeliveryItemView[]
}

/** The fields of a document row an item is built from. */
export type ItemRow = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
}

/** The fields of the version an item is built from. */
export type ItemVersion = {
  number: number
  publishedAt: Date | null
  contentHash: string
}

/**
 * Built field by field rather than by spreading the row: a spread would carry
 * `_id`, `projectId`, `envId` and anything a later migration adds straight out
 * to the public web, and the leak would be silent.
 */
export function toItemView(
  row: ItemRow,
  version: ItemVersion,
  schema: string | null,
): DeliveryItemView {
  return {
    key: row.key,
    locale: row.locale,
    type: row.type,
    title: row.title,
    order: row.order,
    tags: row.tags,
    schema,
    version: version.number,
    // Null where the version has never been published, which only a preview
    // listing can reach: `published()` selects on the published pointer, so a
    // published listing's version always has an instant.
    publishedAt: version.publishedAt?.toISOString() ?? null,
    contentHash: version.contentHash,
  }
}

/** Whatever an `_index` said about its folder, with the defaults for what it did not. */
export function toFolderMeta(settings: FolderSettings | null): DeliveryFolderMeta {
  return {
    title: settings?.title ?? null,
    description: settings?.description ?? null,
    // `null` rather than 0: a folder that says nothing about its order is not
    // claiming to come first, and `byOrderThen` sorts it after the ones that do.
    order: settings?.order ?? null,
  }
}

/** A folder and whatever its `_index` said about it. */
export function toFolderView(path: string, settings: FolderSettings | null): DeliveryFolderView {
  return { path, ...toFolderMeta(settings) }
}

/**
 * Order first, then the path — with anything that states no order coming last.
 *
 * `order` is an editor's arrangement and the path is the tie-break, so a folder
 * nobody has arranged sorts alphabetically at the end rather than jumping to
 * the front on a `null` compared as zero.
 */
export function byOrderThen<T>(
  orderOf: (item: T) => number | null,
  nameOf: (item: T) => string,
): (a: T, b: T) => number {
  return (a, b) => {
    const left = orderOf(a)
    const right = orderOf(b)
    if (left !== right) {
      if (left === null) return 1
      if (right === null) return -1
      return left - right
    }
    return nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0
  }
}

/** One hit: a place in a published page that answers the question (spec §6.6). */
export type SearchHitView = {
  key: string
  title: string
  /** `null` on a document-level hit — and `anchor` is null with it, always. */
  heading: string | null
  /** The fragment to scroll to: the heading's slug, or `null`. */
  anchor: string | null
  /** Plain text. The site marks the terms itself. */
  snippet: string
  /** Mongo's `textScore`: comparable within one answer and meaningless across two. */
  score: number
  /** The locale the text was written in, which is `_meta.locale` only when they agree. */
  locale: string
  /** Present only on a hit served from the project's default locale instead (§6.4). */
  fallbackLocale?: string
}

/** What `GET /search` answers. */
export type SearchResultView = {
  hits: SearchHitView[]
  /** The size of the merged window — 200 entries per locale — and exact for everything reachable. */
  total: number
  _meta: { q: string; locale: string; limit: number; offset: number }
}

/**
 * Where one field of a data lake came from, keyed by the field's full path:
 * the copy, the locale that answered, its version and what the default locale
 * filled in — or `missing`, when the field holds `null` because the copy has
 * nothing published or cannot be held at all.
 *
 * `fallbacks` is `_meta.fallbacks`' encoding on a single document: dotted
 * paths relative to that copy, or `['*']` when the whole copy came from the
 * default locale. `locale` is that document's `_meta.resolvedLocale`, named as
 * the design names it.
 */
export type LakeFieldMeta =
  | { key: string; locale: string; version: number; fallbacks: string[] }
  | { key: string; missing: true }

/**
 * What `GET /lake/:name` answers. `fields` is the tree the lake's paths make;
 * `_meta.fields` stays flat, keyed by the full path.
 */
export type ResolvedLake = {
  name: string
  /** The locale asked for, after defaulting. */
  locale: string
  /**
   * Each path split on `.`: a group is an object holding only its own paths, a
   * leaf its copy as `content/<key>?refs=0` serves it, or `null`. A group sits
   * where its first path sits; inside it, paths keep body order.
   */
  fields: Record<string, unknown>
  _meta: {
    /** The lake document's published version, not any copy's. */
    version: number
    /** ISO 8601. */
    publishedAt: string
    /** `contentHash({ name, locale, fields })` after asset inlining: the ETag's source. */
    contentHash: string
    /** Flat, by full path: a path present here is a copy, not a group. */
    fields: Record<string, LakeFieldMeta>
    /** Paths relative to `fields`, through the groups: `page.home.hero.image`. */
    assets: ResolvedAssetReference[]
    assetsTruncated?: true
  }
}
