import { z } from 'zod'
import { DOCUMENT_TYPES } from '../documents/folder-settings'
import { content, nullableIsoDateTime } from '../openapi/wire'

/**
 * `ResolvedReference`: one reference that was inlined, and what happened to it.
 *
 * One object with optional fields rather than a `oneOf` of two: a client reads
 * this as a list and branches on `missing`, and a union would make the common
 * case — reading `key` and `path` — a narrowing exercise in every generated
 * language.
 */
export const resolvedReferenceSchema = z
  .strictObject({
    /** Dotted, and relative to the *root* document — `hero.cta`. */
    path: z.string(),
    key: z.string(),
    /** Which locale the target resolved to. Absent when it is missing. */
    resolvedLocale: z.string().optional(),
    /** The version of the target that was inlined. Absent when it is missing. */
    version: z.number().optional(),
    /** Present, and `true`, exactly when the slot was filled with `null`. */
    missing: z.literal(true).optional(),
  })
  .meta({
    description:
      'Either resolved — `resolvedLocale` and `version` describe the document ' +
      'inlined at `path` — or `missing: true`, meaning the slot holds `null`.',
  })

/**
 * `ResolvedAssetReference`: one asset pointer the answer met, and whether it
 * resolved.
 *
 * The same shape as `ResolvedReference`, and one object with an optional field
 * rather than a `oneOf` of two, for the same reason: a client reads this as a
 * list and branches on `missing`.
 */
export const resolvedAssetReferenceSchema = z
  .strictObject({
    /** Dotted, and relative to the *root* document — `hero.image`. */
    path: z.string(),
    id: z.string(),
    /** Present, and `true`, exactly when the slot holds `null`: no asset by this id in the project. */
    missing: z.literal(true).optional(),
  })
  .meta({ description: 'One asset pointer the answer met, and whether it resolved.' })

/** `ResolvedMeta`: where the body a reader is holding actually came from. */
export const resolvedMetaSchema = z
  .strictObject({
    resolvedLocale: z.string(),
    /** Non-null exactly when `fallbacks` is non-empty. */
    fallbackLocale: z.string().nullable(),
    /** Dotted field paths, or the single entry `*` for the whole document. */
    fallbacks: z.array(z.string()),
    version: z.number(),
    /** Null in a preview of a version that has not gone live — a document never published. */
    publishedAt: nullableIsoDateTime,
    /** The hash of *this* answer, which is what the ETag is built from. */
    contentHash: z.string(),
    /**
     * Every reference inlined into the body, in the order a walk of it meets
     * them. Empty when there are none, or when `refs=0` left them alone; a
     * reference the depth limit stopped at is not reported.
     */
    refs: z.array(resolvedReferenceSchema),
    /**
     * Present, and `true`, when the answer stopped inlining at its budget:
     * the references past that point are still `{ $ref }` objects in the body
     * and are not in `refs`.
     */
    refsTruncated: z.literal(true).optional(),
    /**
     * Present, and `true`, exactly when this answer came from a `preview=`
     * token: the body is the draft rather than what a reader is served.
     * Absent on every published read.
     */
    preview: z.literal(true).optional(),
    /**
     * Every asset pointer in the body, in the order a walk of it meets them —
     * at every depth and whatever `refs=` said, because an asset is a leaf.
     * Empty when the body holds none.
     */
    assets: z.array(resolvedAssetReferenceSchema),
    /**
     * Present, and `true`, when more than 500 distinct ids were met: the
     * pointers past that point are still `{ $asset }` objects in the body and
     * are not in `assets`.
     */
    assetsTruncated: z.literal(true).optional(),
  })
  .meta({
    description:
      'Which locale the body came from, and which fields were filled in behind it. ' +
      'Nothing in the merged body itself says which is which.',
  })

/**
 * `ResolvedDocument`: one document as delivery serves it.
 *
 * `locale` is what was *asked for* and `_meta.resolvedLocale` is where the body
 * came from. Keeping the two apart is what lets a reader ask for `de`, be told
 * the page is still in `en`, and cache the two answers separately.
 */
export const resolvedDocumentSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    content,
    _meta: resolvedMetaSchema,
  })
  .meta({ description: 'One published document, resolved into the locale asked for.' })

/** `DeliveryFolderMeta`: what a folder's published `_index` says about it. */
export const deliveryFolderMetaSchema = z
  .strictObject({
    title: z.string().nullable(),
    description: z.string().nullable(),
    /** Null rather than 0: a folder nobody arranged sorts after the ones that were. */
    order: z.number().nullable(),
  })
  .meta({ description: 'A folder’s own metadata, as its published `_index` describes it.' })

/** `DeliveryFolder`: one folder under the prefix, and where it sits. */
export const deliveryFolderSchema = deliveryFolderMetaSchema
  .extend({
    /** Slash-terminated, and always below the requested prefix. */
    path: z.string(),
  })
  .meta({ description: 'A folder below the requested prefix.' })

/** `DeliveryItem`: one published document as a navigation entry. */
export const deliveryItemSchema = z
  .strictObject({
    key: z.string(),
    /** The locale this item resolved to — not necessarily the one asked for. */
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    title: z.string().nullable(),
    order: z.number(),
    tags: z.array(z.string()),
    /**
     * The schema in force for the item's *key*: its own, else the default
     * locale's row, else the folder's `defaultSchema`.
     */
    schema: z.string().nullable(),
    version: z.number(),
    /** Null in a preview listing of a version that has not gone live. */
    publishedAt: nullableIsoDateTime,
    contentHash: z.string(),
  })
  .meta({
    description:
      'Everything needed to draw a link, and nothing that would let a reader ' +
      'reconstruct the body. `schema` is the binding of the *key*: the item’s own ' +
      'row where it names one, otherwise the default locale’s row for the key, ' +
      'otherwise the folder’s `defaultSchema`, and under all three the component the ' +
      'stored body was written under — so an item that resolved to a ' +
      'translation reports what its body was measured against rather than nothing.',
  })

/** `DeliveryListing`: what `GET /list` answers. */
export const deliveryListViewSchema = z
  .strictObject({
    prefix: z.string(),
    /** The locale asked for, not the one each item resolved to. */
    locale: z.string(),
    /** The prefix's own `_index`, or null when it has no published one. */
    folder: deliveryFolderMetaSchema.nullable(),
    folders: z.array(deliveryFolderSchema),
    items: z.array(deliveryItemSchema),
  })
  .meta({
    description:
      'The navigation under a folder: the prefix’s own `_index` as `folder`, what is ' +
      'published below it, and where each of those sits. Bodies are deliberately ' +
      'absent — a menu of a hundred pages would carry a hundred of them.',
  })

/** `SearchHit`: one place in one published page that answers the question. */
export const searchHitSchema = z
  .strictObject({
    key: z.string(),
    title: z.string(),
    heading: z.string().nullable(),
    anchor: z.string().nullable(),
    snippet: z.string(),
    score: z.number(),
    locale: z.string(),
    fallbackLocale: z.string().optional(),
  })
  .meta({
    description:
      'A hit names the document, the heading it was found under and that heading’s ' +
      '`anchor` — the fragment to append to the page’s URL. `heading` and `anchor` are ' +
      'null **together**, on a hit that is about the page as a whole. `snippet` is plain ' +
      'text with no markup at all: a site marks the terms itself, which is the only way ' +
      'the marking can match its own tokenisation. `score` is comparable within one ' +
      'answer and meaningless across two — sorting by it or showing it is using it ' +
      'right, thresholding on it is not. `locale` is the locale the text was *written* ' +
      'in; `fallbackLocale` is present only when that is the project’s default rather ' +
      'than the locale asked for.',
  })

/** `SearchResult`: what `GET /search` answers. */
export const searchResultSchema = z
  .strictObject({
    hits: z.array(searchHitSchema),
    total: z.number(),
    _meta: z.strictObject({
      q: z.string(),
      locale: z.string(),
      limit: z.number(),
      offset: z.number(),
    }),
  })
  .meta({
    description:
      'The published pages that answer a question, best first. `total` is the size of a ' +
      '**200-entry window per locale**, not of the whole match set: there is no deep ' +
      'paging, and `total` is exact for everything a caller can reach. It may exceed ' +
      '200 where a fallback locale was merged in; paging still stops at 200.',
  })
