import type { FolderSettings } from '../documents/folder-settings'

/**
 * One published document as a navigation entry: everything needed to draw a
 * link, and nothing that would let a reader reconstruct the body.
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
  /** ISO 8601, so a cached listing and a fresh one are byte-identical. */
  publishedAt: string
  /** The hash of this locale's published body, not of a merge. */
  contentHash: string
}

/** One folder under the prefix, as its published `_index` describes it. */
export type DeliveryFolderView = {
  /** Slash-terminated, and always below the requested prefix. */
  path: string
  /** `null` when the folder has no published `_index` in the default locale. */
  title: string | null
  description: string | null
  order: number | null
}

/** What `GET /list` answers. */
export type DeliveryListView = {
  prefix: string
  /** The locale that was asked for, not the one each item resolved to. */
  locale: string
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
  createdAt: Date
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
    // Only ever a published version reaches here, so the right-hand side is
    // unreachable; it is here so the type is honest without an assertion that
    // would outlive the reason for it.
    publishedAt: (version.publishedAt ?? version.createdAt).toISOString(),
    contentHash: version.contentHash,
  }
}

/** A folder and whatever its `_index` said about it. */
export function toFolderView(path: string, settings: FolderSettings | null): DeliveryFolderView {
  return {
    path,
    title: settings?.title ?? null,
    description: settings?.description ?? null,
    // `null` rather than 0: a folder that says nothing about its order is not
    // claiming to come first, and `byOrderThen` sorts it after the ones that do.
    order: settings?.order ?? null,
  }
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
