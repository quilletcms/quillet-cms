import { z } from 'zod'
import { DIFF_STATUSES } from './classify'
import { BULK_STATUSES } from './sync.service'

/** `DiffResult`: which way — if either — one document has moved. */
export const diffResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(DIFF_STATUSES),
    /** The version the server holds, or null when it holds nothing. */
    remoteVersion: z.number().nullable(),
    remoteHash: z.string().nullable(),
  })
  .meta({
    description:
      'One document’s standing between a working copy and the server. `conflict` ' +
      'means both sides changed and the CLI has to choose.',
  })

/** What `POST /sync/diff` answers: one entry per document, either side has. */
export const diffResponseSchema = z
  .strictObject({ results: z.array(diffResultSchema) })
  .meta({ description: 'The comparison, one entry per document either side holds.' })

/** `BulkResult`: what a push did to one entry. */
export const bulkResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /**
     * `created` for a key that did not exist, `updated` for one that moved,
     * `unchanged` for a re-push of the same bytes, and `deleted`/`not-found`
     * for the deletion half.
     */
    status: z.enum(BULK_STATUSES),
    /** The version the document holds now, or null for a key serving nothing. */
    version: z.number().nullable(),
  })
  .meta({
    description:
      'What the push did to one document or deletion. A write that brings a deleted ' +
      'key back reports `updated` even when the bytes are unchanged and no version is ' +
      'appended: the key is serving again, which is a change a lock file has to record.',
  })

/** What `POST /sync/bulk` answers: one entry per document and per deletion. */
export const bulkResponseSchema = z.strictObject({ results: z.array(bulkResultSchema) }).meta({
  description:
    'The batch, entry by entry. A push produces drafts: publishing is a separate ' +
    'call with a separate scope.',
})
