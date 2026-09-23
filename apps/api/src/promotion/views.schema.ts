import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'
import { COMPARE_STATUSES } from './compare'
import { PROMOTION_KINDS, PROMOTION_STATUSES } from './schemas/promotion.schema'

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

/** The scope a record stored, as it arrived. */
const promotionScopeSchema = z.strictObject({
  prefix: z.string(),
  locales: z.array(z.string()).nullable(),
})

/** The totals the listing shows without reading `entries` (§3.1). */
const promotionCountsSchema = z.strictObject({
  created: z.number(),
  updated: z.number(),
  unchanged: z.number(),
  deleted: z.number(),
  notFound: z.number(),
  published: z.number(),
})

/** `PromotionSummaryView`: everything of §3.1 but `entries`. */
export const promotionSummaryViewSchema = z
  .strictObject({
    id: z.string(),
    kind: z.enum(PROMOTION_KINDS),
    /** The key the call named, stored as a string and rendered without a lookup. */
    from: z.string(),
    to: z.string(),
    actor: z.string(),
    at: isoDateTime,
    scope: z.array(promotionScopeSchema).nullable(),
    publish: z.boolean(),
    message: z.string(),
    counts: promotionCountsSchema,
  })
  .meta({
    description:
      'One promotion or clone that committed. The listing answers these, so ten ' +
      'records cost ten small rows.',
  })

/** `PromotionView`: a summary with the entries it applied. */
export const promotionViewSchema = promotionSummaryViewSchema
  .extend({
    entries: z.array(
      z.strictObject({
        key: z.string(),
        locale: z.string(),
        status: z.enum(PROMOTION_STATUSES),
        /** The number the target holds now; `null` after a deletion. */
        version: z.number().nullable(),
        /** Whether *this call* made it live. */
        published: z.boolean(),
      }),
    ),
  })
  .meta({ description: 'One promotion, with what each of its entries did.' })

/** `PromotionPage`: a keyset page of the trail, newest first. */
export const promotionPageSchema = z
  .strictObject({
    items: z.array(promotionSummaryViewSchema),
    /** The last row's id, and `null` when this page was the last one. */
    nextCursor: z
      .string()
      .nullable()
      .meta({
        description:
          'The last record’s id, to send back as `cursor`; `null` when this page was ' +
          'the last one.',
      }),
  })
  .meta({ description: 'A page of the promotions into one environment, newest first.' })
