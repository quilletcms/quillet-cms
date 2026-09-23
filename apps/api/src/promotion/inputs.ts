import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { CONTENT_HASH_PATTERN } from '../documents/content-hash'
import { MAX_BATCH_ENTRIES, MAX_SCOPE_ENTRIES, syncScopeSchema } from '../sync/inputs'

/** The heading on every 422 the compare route raises. */
export const COULD_NOT_COMPARE = 'Could not compare the environments.'

/** The heading on every 422 the promote route raises. */
export const COULD_NOT_PROMOTE = 'Could not promote.'

/** The heading on every 422 the promotions listing raises (§7). */
export const COULD_NOT_LIST_PROMOTIONS = 'Could not list the promotions.'

/** What a `from` naming no environment of this project is told. */
export const NO_SUCH_ENVIRONMENT = 'No such environment.'

/** What an `id` naming no record of this environment is told (§7). */
export const NO_SUCH_PROMOTION = 'No such promotion.'

/** What a `from` naming the target is told. */
export const SAME_ENVIRONMENT = 'Choose a different environment to compare with.'

/** What a cursor this API did not issue is told. */
export const BAD_CURSOR = 'Start again from the first page.'

/** What the second entry naming a document already in the promotion is told. */
export const DUPLICATE_PROMOTION_ENTRY = 'This document is already in this promotion; send it once.'

/** What a caller is told when a promotion lost the race every time it tried. */
export const PROMOTION_RACE_LOST = 'Another writer changed these documents; retry the promotion.'

/** What a caller is told when the target moved under a `baseHash`. */
export const PROMOTION_BASE_MOVED =
  'Another writer changed these documents; compare again and retry.'

/** A page of the report: 1 to 500, 200 when the caller named none (§4.1). */
export const MAX_COMPARE_LIMIT = 500
export const DEFAULT_COMPARE_LIMIT = 200

/** A page of the audit listing: 1 to 50, 10 when the caller named none (§7). */
export const MAX_PROMOTIONS_LIMIT = 50
export const DEFAULT_PROMOTIONS_LIMIT = 10

/**
 * The size at which a report stops being a page and starts being a migration.
 *
 * The same bound a clone has and for the same reason (§4.5, §6.2): a dashboard
 * table and a summary walk over more than this are not what either was built
 * for, and the honest answer is "narrow it" rather than a request that runs for
 * a minute.
 */
export const MAX_SCOPE_DOCUMENTS = 20_000

/** The version message every version of one promotion carries (§5.1). */
export const MAX_PROMOTION_MESSAGE = 500

/** A hash as `contentHash` publishes it, for the same reason `sync/inputs` does. */
const BAD_HASH = 'Send the 64-character hash this API gave you.'
const hashSchema = z.string(BAD_HASH).regex(CONTENT_HASH_PATTERN, BAD_HASH)

const scopeArray = z
  .array(syncScopeSchema, 'Name the folders to compare.')
  .min(1, 'Name at least one folder, or "" for the whole environment.')
  .max(MAX_SCOPE_ENTRIES, `Name at most ${MAX_SCOPE_ENTRIES} folders.`)

export const compareSchema = z.strictObject({
  from: z.string('Name the environment to compare with.'),
  scope: scopeArray,
  limit: z.coerce
    .number('Ask for a whole number of rows.')
    .int('Ask for a whole number of rows.')
    .min(1, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .max(MAX_COMPARE_LIMIT, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .optional()
    .default(DEFAULT_COMPARE_LIMIT),
  cursor: z.string().nullable().optional().default(null),
})

export type CompareInput = z.infer<typeof compareSchema>

/**
 * One entry of a promotion (§5.1).
 *
 * It says nothing about *what to do*: what to do is read from the source, and
 * an entry that carried an instruction would be a second source of truth about
 * a decision the report already made.
 *
 * `baseHash` and `sourceHash` are `sync/bulk`'s three states each — a hash,
 * `null` for "there must be nothing here", and absent for "whatever is there".
 * The dashboard sends `baseHash` and not `sourceHash`; the CLI may send both
 * (§8.7).
 */
const promoteEntrySchema = z.strictObject({
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  baseHash: hashSchema.nullable().optional(),
  sourceHash: hashSchema.nullable().optional(),
})

export type PromoteEntryInput = z.infer<typeof promoteEntrySchema>

export const promoteSchema = z.strictObject({
  from: z.string('Name the environment to promote from.'),
  scope: scopeArray.optional(),
  entries: z
    .array(promoteEntrySchema, 'Name the documents to promote.')
    .min(1, 'Name at least one document to promote.')
    .max(MAX_BATCH_ENTRIES, `Send at most ${MAX_BATCH_ENTRIES} entries in one call.`),
  publish: z.boolean('Choose yes or no.').optional().default(false),
  message: z
    .string()
    .max(MAX_PROMOTION_MESSAGE, `Use at most ${MAX_PROMOTION_MESSAGE} characters.`)
    .optional(),
})

export type PromoteInput = z.infer<typeof promoteSchema>

/** `GET …/promotions` — a keyset page of the audit trail (§7). */
export const promotionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number('Ask for a whole number of records.')
    .int('Ask for a whole number of records.')
    .min(1, `Ask for between 1 and ${MAX_PROMOTIONS_LIMIT} records.`)
    .max(MAX_PROMOTIONS_LIMIT, `Ask for between 1 and ${MAX_PROMOTIONS_LIMIT} records.`)
    .optional()
    .default(DEFAULT_PROMOTIONS_LIMIT)
    .meta({
      description: `How many records to return: 1 to ${MAX_PROMOTIONS_LIMIT}. Defaults to ${DEFAULT_PROMOTIONS_LIMIT}.`,
    }),
  cursor: z
    .string()
    .optional()
    .meta({
      description:
        'The `nextCursor` of the previous page — the last record’s id. Pass it back ' +
        'unchanged; the page after it is the records older than it.',
    }),
})

export type PromotionsQuery = z.infer<typeof promotionsQuerySchema>

/**
 * Parses a zod schema and turns its failure into this route's 422.
 *
 * One helper rather than the same five lines in four handlers: the heading is
 * what differs between them, and it is the argument. `zodToFields` is what
 * every other controller uses, so an unknown field lands on the field rather
 * than on `_form`.
 */
export function parseInput<T>(schema: z.ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  throw new FieldValidationException(zodToFields(parsed.error), message)
}
