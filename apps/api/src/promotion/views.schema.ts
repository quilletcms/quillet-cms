import { z } from 'zod'
import { COMPARE_STATUSES } from './compare'
import { PROMOTION_STATUSES } from './schemas/promotion.schema'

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

/** One entry of a promotion, and what became of it (§5.3). */
export const promoteResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(PROMOTION_STATUSES),
    /** The number the target holds now; `null` after a deletion. */
    version: z.number().nullable(),
    /** `null` when `publish` was false; otherwise what this call did to delivery. */
    publishStatus: z.enum(['published', 'unchanged']).nullable(),
  })
  .meta({ description: 'What one entry of a promotion did in the target.' })

/** `PromoteResponse`: the record's id and a row per entry, in request order. */
export const promoteResponseSchema = z
  .strictObject({
    promotion: z.string(),
    results: z.array(promoteResultSchema),
  })
  .meta({ description: 'What a promotion applied, in the order it was asked for.' })
