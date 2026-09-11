import { z } from 'zod'
import { DOCUMENT_TYPES } from '../documents/folder-settings'
import { content, isoDateTime } from '../openapi/wire'

/** `ResolvedMeta`: where the body a reader is holding actually came from. */
export const resolvedMetaSchema = z
  .strictObject({
    resolvedLocale: z.string(),
    /** Non-null exactly when `fallbacks` is non-empty. */
    fallbackLocale: z.string().nullable(),
    /** Dotted field paths, or the single entry `*` for the whole document. */
    fallbacks: z.array(z.string()),
    version: z.number(),
    publishedAt: isoDateTime,
    /** The hash of *this* answer, which is what the ETag is built from. */
    contentHash: z.string(),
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

/** `DeliveryFolder`: one folder under the prefix, as its `_index` describes it. */
export const deliveryFolderSchema = z
  .strictObject({
    /** Slash-terminated, and always below the requested prefix. */
    path: z.string(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    /** Null rather than 0: a folder nobody arranged sorts after the ones that were. */
    order: z.number().nullable(),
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
    /** The schema in force for this item, folder default included. */
    schema: z.string().nullable(),
    version: z.number(),
    publishedAt: isoDateTime,
    contentHash: z.string(),
  })
  .meta({
    description:
      'Everything needed to draw a link, and nothing that would let a reader ' +
      'reconstruct the body.',
  })

/** `DeliveryListing`: what `GET /list` answers. */
export const deliveryListViewSchema = z
  .strictObject({
    prefix: z.string(),
    /** The locale asked for, not the one each item resolved to. */
    locale: z.string(),
    folders: z.array(deliveryFolderSchema),
    items: z.array(deliveryItemSchema),
  })
  .meta({
    description:
      'The navigation under a folder: what is published, and where it sits. Bodies ' +
      'are deliberately absent — a menu of a hundred pages would carry a hundred of them.',
  })
