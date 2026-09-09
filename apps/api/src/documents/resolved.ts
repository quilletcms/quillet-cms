/**
 * Where the body a reader is holding actually came from.
 *
 * A resolved document is not a row: it is one locale's content with another's
 * filled in behind it, and once the two are merged nothing in the body itself
 * says which is which. This is the part of the answer that does — a translation
 * dashboard's "still in English" list and a reader's language notice are both
 * made of it, and neither could be reconstructed afterwards.
 */
export type ResolvedMeta = {
  /**
   * The locale the content came from: the one that was asked for, or the
   * project's default when nothing was published in it.
   */
  resolvedLocale: string
  /**
   * The locale that filled the gaps, or `null` when there were none. Non-null
   * exactly when `fallbacks` is non-empty, so a client has one thing to check.
   */
  fallbackLocale: string | null
  /**
   * The fields that came from `fallbackLocale`, as dotted paths — or the single
   * entry `*`, meaning the whole document did.
   */
  fallbacks: string[]
  /** The version number of `resolvedLocale`'s document, not of the merge. */
  version: number
  /** When that version went live, as ISO 8601. */
  publishedAt: string
  /**
   * The hash of *this* answer — key, locale, type and merged content — which
   * is what the delivery API's ETag is built from.
   *
   * Neither locale's stored hash would do: the merged body is a third thing,
   * and an ETag taken from the requested locale would stay unchanged while the
   * fallback content under it was rewritten.
   */
  contentHash: string
}

/**
 * One document as delivery serves it: the requested locale's content, the
 * default's where the translation is silent, and a record of the difference.
 *
 * `locale` is the locale that was *asked for*, which is what a cache key and a
 * `Content-Language` are made of; `_meta.resolvedLocale` is where the body came
 * from. Keeping them apart is what lets a client ask for `de`, be told the page
 * is still in `en`, and cache the two answers separately.
 */
export type ResolvedDocument = {
  key: string
  locale: string
  /** `json`, `md` or `text` — the requested locale's, when it has one. */
  type: string
  content: unknown
  _meta: ResolvedMeta
}
