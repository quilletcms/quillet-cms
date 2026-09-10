import { z } from 'zod'
import { DIFF_STATUSES } from './classify'
import { BULK_STATUSES } from './sync.service'

/** What `POST /sync/diff` answers: one entry per document, either side has. */
export const diffResponseSchema = z
  .object({
    results: z.array(
      z.object({
        key: z.string(),
        locale: z.string(),
        status: z.enum(DIFF_STATUSES),
        /** The version the server holds, or null when it holds nothing. */
        remoteVersion: z.number().nullable(),
        remoteHash: z.string().nullable(),
      }),
    ),
  })
  .meta({
    description:
      'Which way — if either — each document has moved since the last sync. ' +
      '`conflict` means both sides changed and the CLI has to choose.',
  })

/** What `POST /sync/bulk` answers: one entry per document and per deletion. */
export const bulkResponseSchema = z
  .object({
    results: z.array(
      z.object({
        key: z.string(),
        locale: z.string(),
        status: z.enum(BULK_STATUSES),
        /** The version the document holds now, or null for a key serving nothing. */
        version: z.number().nullable(),
      }),
    ),
  })
  .meta({
    description:
      'What the push did to each entry. A push produces drafts: publishing is a ' +
      'separate call with a separate scope.',
  })
