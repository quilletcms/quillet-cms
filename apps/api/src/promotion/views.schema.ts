import { z } from 'zod'
import { COMPARE_STATUSES } from './compare'

/** One row of the report (§4.2). */
export const compareItemSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(COMPARE_STATUSES),
    /** The source's type, or the target's for a `removed` row. */
    type: z.string(),
    /** The target's, `null` when it holds nothing here. */
    targetType: z.string().nullable(),
    title: z.string().nullable(),
    sourceVersion: z.number().nullable(),
    sourceHash: z.string().nullable(),
    targetVersion: z.number().nullable(),
    targetHash: z.string().nullable(),
    metadataDiffers: z.boolean(),
    missingRefs: z.array(z.string()),
  })
  .meta({
    description:
      'How one document stands in the target against the source: the two heads, ' +
      'and what a promotion of it would do.',
  })

/** `CompareResponse`: one page of the report, and its summary (§4.2). */
export const compareResponseSchema = z
  .strictObject({
    from: z.string(),
    to: z.string(),
    /** Present on the first page, `null` on every later one. */
    summary: z
      .strictObject({
        added: z.number(),
        changed: z.number(),
        removed: z.number(),
        unchanged: z.number(),
      })
      .nullable(),
    items: z.array(compareItemSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of a comparison between two environments.' })
