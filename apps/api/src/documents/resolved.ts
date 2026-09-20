import type { DocumentType } from './folder-settings'

/**
 * How deep a read follows references when it is not asked.
 *
 * Three, because a page holding components holding a call to action is the
 * shape a site is actually built in, and the level below that is usually a
 * value rather than another document.
 */
export const DEFAULT_REF_DEPTH = 3

/**
 * The deepest a reader may ask to go.
 *
 * The only thing standing between a reference that points back at its referrer
 * and a resolution that never ends: a cycle is cut by the depth and by nothing
 * else, so the depth has to have a ceiling. It also bounds the work, which
 * grows with the number of references at every level below it.
 */
export const MAX_REF_DEPTH = 5

/**
 * How far "who is affected by a change to this key" climbs through `refs[]`.
 *
 * Two hops: a page holding a component holding the thing that changed. The
 * delivery cache purges this far and the publish-impact summary lists this
 * far, and they are one constant so the summary never stops short of a
 * document the cache has forgotten. The two are not the same set: the cache
 * purges every locale of a referrer it reaches, while the summary names a
 * referrer once, under the locale whose reading actually changes.
 *
 * Two rather than "all of them" because beyond that the closure is unbounded —
 * a component used on every page of a site would make one publish a walk over
 * the whole environment, on the hot path of the publish itself. What the cache
 * misses that way is covered by its TTL.
 */
export const REFERRER_HOPS = 2

/**
 * How many references one answer will inline, at every depth together.
 *
 * The depth bounds how *deep* a resolution goes and says nothing about how
 * wide it is: a page with two hundred components, each holding five of their
 * own, is a thousand documents to read for one request. This is the ceiling on
 * that — and the reason `refsTruncated` exists, because silently serving half
 * a page would be worse than serving a page that says it is half.
 *
 * Counted per `refs` *entry produced*, not per document read. A slot pointing
 * at a target the request has already resolved costs nothing to read and still
 * emits another copy of that target's own references, re-based; a budget spent
 * on reads would let those copies multiply down the chain unbounded while
 * never running out. So `refs` is O(this) on every answer, as §6 promises.
 */
export const MAX_INLINED_REFS = 200

/**
 * How many distinct assets one answer inlines.
 *
 * The ceiling `MAX_INLINED_REFS` is for references, and for the same reason: a
 * body is written by an author and nothing in it bounds how many pointers it
 * holds, while the read behind them is one query whose result this holds in
 * memory. Past it the pointers are left exactly as they were written and the
 * root says so (§6.2) — half a gallery served as though it were the whole one
 * would be worse than a gallery that says it is half.
 *
 * Counted per *distinct id*, not per pointer: a page that shows one logo in
 * three hundred slots costs one row, and charging it three hundred would
 * truncate an answer that never cost anything.
 */
export const MAX_INLINED_ASSETS = 500

/**
 * One `{ "$asset" }` the answer met, and what happened to it.
 *
 * The same shape as `ResolvedReference` and for the same reason: a client reads
 * this as a list and branches on `missing`, which is `true` exactly when the
 * slot holds `null` because the project has no asset by that id.
 *
 * A pointer past `MAX_INLINED_ASSETS` is *not* here, as a reference the depth
 * stopped at is not in `refs`: nothing was decided about it, its `{ $asset }`
 * object is still in the body, and reporting it would say the API had looked
 * when it had not.
 */
export type ResolvedAssetReference = {
  /** Dotted, and relative to the root document — `hero.image`, not `image`. */
  path: string
  id: string
  /** Present, and `true`, exactly when the slot was filled with `null`. */
  missing?: true
}

/**
 * One reference the answer reached, and what happened to it.
 *
 * Either resolved — `resolvedLocale` and `version` describe the document that
 * was inlined — or `missing: true`, meaning the slot holds `null` because the
 * target does not exist or is not published. One shape rather than two because
 * a client reads this as a list, and `missing` is the single field it branches
 * on.
 *
 * A reference the depth limit stopped at is *not* here: nothing was decided
 * about it, its `{ $ref }` object is still in the body, and reporting it would
 * say the API had looked when it had not.
 */
export type ResolvedReference = {
  /**
   * Dotted, and relative to the root document — `hero.cta`, not `cta`. A
   * reference inside an inlined document is re-based onto the path that
   * reached it, so every entry addresses the body the caller is holding.
   */
  path: string
  key: string
  /** Which locale the target resolved to. Absent when it is missing. */
  resolvedLocale?: string
  /** The version of the target that was inlined. Absent when it is missing. */
  version?: number
  /** Present, and `true`, exactly when the slot was filled with `null`. */
  missing?: true
}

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
  /**
   * When that version went live, as ISO 8601 — `null` in a preview of a
   * version that has not, which includes every document that never has.
   */
  publishedAt: string | null
  /**
   * The hash of *this* answer — key, locale, type and merged content — which
   * is what the delivery API's ETag is built from.
   *
   * Neither locale's stored hash would do: the merged body is a third thing,
   * and an ETag taken from the requested locale would stay unchanged while the
   * fallback content under it was rewritten.
   */
  contentHash: string
  /**
   * Every reference that was inlined into `content`, in the order a walk of
   * the body meets them — empty when the document has none, or when `refs=0`
   * asked for the references to be left alone.
   */
  refs: ResolvedReference[]
  /**
   * Present, and `true`, when the answer hit `MAX_INLINED_REFS` and stopped:
   * the references past that point are still `{ $ref }` objects in the body
   * and are not in `refs`. Absent on every answer that inlined everything it
   * found, so a client has one thing to check rather than a count to compare.
   */
  refsTruncated?: true
  /**
   * Present, and `true`, exactly when this answer came from a preview token:
   * the body is the draft, not what a reader is being served. Absent on every
   * published read, so nothing about a published answer — its shape, its hash
   * or its ETag — moved when previewing was added.
   */
  preview?: true
  /**
   * Every asset pointer in the body, in the order a walk of it meets them, with
   * paths re-based onto the root as `refs` are.
   *
   * Every depth and whatever `refs=` said: an asset is a leaf, so there is no
   * depth to bound it by, and the walk runs once over the body the caller is
   * actually holding. Empty when the body holds none.
   */
  assets: ResolvedAssetReference[]
  /**
   * Present, and `true`, when more than `MAX_INLINED_ASSETS` distinct ids were
   * met: the pointers past that point are still `{ $asset }` objects in the
   * body and are not in `assets`. Absent on every answer that inlined
   * everything it found, so a client has one thing to check rather than a count
   * to compare.
   */
  assetsTruncated?: true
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
  type: DocumentType
  content: unknown
  _meta: ResolvedMeta
}
