import { z } from 'zod'
import { content, isoDateTime, nullableIsoDateTime } from '../openapi/wire'
import { DOCUMENT_TYPES } from './folder-settings'
import { PUBLISH_STATUSES } from './publishing.service'
import { SCHEMA_SOURCES, SEARCHABLE_SOURCES } from './views'

/**
 * `DocumentView`, as it arrives on the wire.
 *
 * `content` is optional because it is: a single read and a write carry the
 * body, and a listing deliberately does not — a page of a hundred documents
 * would otherwise carry a hundred bodies to draw a navigation tree.
 */
export const documentViewSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    title: z.string().nullable(),
    order: z.number(),
    tags: z.array(z.string()),
    /** Already resolved against the folder: never null, whatever was stored. */
    searchable: z.boolean(),
    searchableSource: z.enum(SEARCHABLE_SOURCES),
    /** What the document names itself; null when it inherits its folder's. */
    schema: z.string().nullable(),
    /** The one in force, folder default included. Null for md and text. */
    effectiveSchema: z.string().nullable(),
    /** Null exactly when `effectiveSchema` is. */
    schemaSource: z.enum(SCHEMA_SOURCES).nullable(),
    /** The draft head — what the dashboard edits — or null before the first write. */
    version: z.number().nullable(),
    contentHash: z.string().nullable(),
    /** What delivery serves; null while nothing is published. */
    publishedVersion: z.number().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
    content: content.optional(),
  })
  .meta({ description: 'One document in one locale, as the management API sees it.' })

/** `DocumentPage`: one page of a listing, and where to resume. */
export const documentPageSchema = z
  .strictObject({
    items: z.array(documentViewSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of documents, newest cursor last.' })

/** `DocumentVersionView`: one entry of a document's history. */
export const documentVersionViewSchema = z
  .strictObject({
    number: z.number(),
    contentHash: z.string(),
    message: z.string().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    publishedAt: nullableIsoDateTime,
    unpublishedAt: nullableIsoDateTime,
    content,
  })
  .meta({ description: 'One immutable version of a document.' })

/** `PublishResult`: the state of one document after a publish or an unpublish. */
export const publishResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /** The version live now, or null when nothing is. */
    version: z.number().nullable(),
    publishedAt: nullableIsoDateTime,
    status: z.enum(PUBLISH_STATUSES),
  })
  .meta({
    description:
      'What became of one document. `unchanged` means it was already where it was ' +
      'asked to be, which is not the same as failing.',
  })

/** What `POST /publish` and `POST /unpublish` answer: one entry per target. */
export const publishResponseSchema = z
  .strictObject({ results: z.array(publishResultSchema) })
  .meta({ description: 'The state of every document in the batch after the call.' })
