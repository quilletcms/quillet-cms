import { z } from 'zod'
import { DOCUMENT_TYPES } from '../documents/folder-settings'
import { content, isoDateTime } from '../openapi/wire'

/**
 * `ResolvedDocument`: one document as delivery serves it.
 *
 * `locale` is what was *asked for* and `_meta.resolvedLocale` is where the body
 * came from. Keeping the two apart is what lets a reader ask for `de`, be told
 * the page is still in `en`, and cache the two answers separately.
 */
export const resolvedDocumentSchema = z
  .object({
    key: z.string(),
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    content,
    _meta: z
      .object({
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
      .meta({ description: 'Where the body a reader is holding actually came from.' }),
  })
  .meta({ description: 'One published document, resolved into the locale asked for.' })

/** `DeliveryListView`: what `GET /list` answers. */
export const deliveryListViewSchema = z
  .object({
    prefix: z.string(),
    /** The locale asked for, not the one each item resolved to. */
    locale: z.string(),
    folders: z.array(
      z.object({
        /** Slash-terminated, and always below the requested prefix. */
        path: z.string(),
        title: z.string().nullable(),
        description: z.string().nullable(),
        order: z.number().nullable(),
      }),
    ),
    items: z.array(
      z.object({
        key: z.string(),
        /** The locale this item resolved to — not necessarily the one asked for. */
        locale: z.string(),
        type: z.enum(DOCUMENT_TYPES),
        title: z.string().nullable(),
        order: z.number(),
        tags: z.array(z.string()),
        version: z.number(),
        publishedAt: isoDateTime,
        contentHash: z.string(),
      }),
    ),
  })
  .meta({
    description:
      'The navigation under a folder: what is published, and where it sits. Bodies ' +
      'are deliberately absent — a menu of a hundred pages would carry a hundred of them.',
  })
