import { z } from 'zod'
import {
  FieldValidationException,
  type FieldErrorBody,
  type FieldErrors,
} from '../common/errors/field-error'
import { BAD_PREFIX, documentBodySchema, isFolderPrefix } from '../documents/inputs'

/** The heading on every 422 the CLI's compare route raises. */
export const COULD_NOT_DIFF = 'Could not compare the documents.'

/** The heading on every 422 the CLI's push route raises. */
export const COULD_NOT_PUSH = 'Could not apply the batch.'

/**
 * How many folders one compare may claim.
 *
 * A prefix is a folder the caller's working copy manages, and fifty is far past
 * any real `quillet.json` while keeping the `$or` this turns into a range scan
 * rather than a query plan nobody can read.
 */
export const MAX_PREFIXES = 50

/**
 * How many files one compare may describe.
 *
 * A compare is read-only and answered in a fixed number of queries, so the
 * limit is about the request body and the response, not the database — five
 * thousand is a large content repository, and a client with more of them is
 * doing a migration rather than a `quillet status`.
 */
export const MAX_DIFF_DOCUMENTS = 5000

/**
 * How many documents and deletions one push may carry, together.
 *
 * The batch is a single transaction, so its size is also how long that
 * transaction holds its locks. The CLI batches, so this is a number it plans
 * around rather than a wall it hits.
 */
export const MAX_BATCH_ENTRIES = 500

const localEntrySchema = z.object({
  // Every key here is checked against the key grammar in the service, which is
  // also where a key arriving from any other route is checked.
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  hash: z.string('Send the hash of the file as it is now.'),
  lockHash: z.string().optional(),
  lockVersion: z.number('Enter a whole number.').int('Enter a whole number.').optional(),
})

export const diffSchema = z.object({
  prefixes: z
    .array(z.string(BAD_PREFIX), 'Name the folders this working copy manages.')
    .min(1, 'Name at least one folder, or "" for the whole project.')
    .max(MAX_PREFIXES, `Name at most ${MAX_PREFIXES} folders.`),
  documents: z
    .array(localEntrySchema, 'Send the documents this working copy holds.')
    .max(MAX_DIFF_DOCUMENTS, `Send at most ${MAX_DIFF_DOCUMENTS} documents at a time.`),
})

/** A compare, as the body says it. Key grammar and locales settled in the service. */
export type DiffInput = z.infer<typeof diffSchema>

const deletionSchema = z.object({
  key: z.string('Name the document to delete.'),
  locale: z.string().optional(),
})

export const bulkSchema = z.object({
  documents: documentBodySchema
    .extend({ key: z.string('Name the document.'), locale: z.string().optional() })
    .array()
    .max(MAX_BATCH_ENTRIES, batchTooLarge())
    .optional()
    .default([]),
  deletions: deletionSchema.array().max(MAX_BATCH_ENTRIES, batchTooLarge()).optional().default([]),
})

/** A push, as the body says it. */
export type BulkInput = z.infer<typeof bulkSchema>

/** The one message a batch past the limit gets, whichever half is over it. */
function batchTooLarge(): string {
  return `Send at most ${MAX_BATCH_ENTRIES} documents and deletions in one call.`
}

/**
 * The size of a push, counted the way the transaction feels it.
 *
 * Documents and deletions share the limit because they share the transaction:
 * five hundred of each would be a thousand writes under one set of locks, which
 * is exactly what the limit exists to prevent.
 */
export function assertBatchSize(input: BulkInput): void {
  if (input.documents.length + input.deletions.length > MAX_BATCH_ENTRIES) {
    throw new FieldValidationException({ documents: batchTooLarge() }, COULD_NOT_PUSH)
  }
}

/**
 * The folders a working copy manages, or a 422 naming every bad one.
 *
 * Checked before the documents are, because the documents are checked *against*
 * them: a compare whose prefixes are wrong cannot say anything useful about
 * whether a key falls inside them.
 */
export function parsePrefixes(raw: string[]): string[] {
  const fields: FieldErrors = {}
  raw.forEach((prefix, index) => {
    if (!isFolderPrefix(prefix)) fields[`prefixes.${index}`] = BAD_PREFIX
  })
  if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_DIFF)
  return raw
}

/** Whether `key` lives under any of the folders the caller claimed. */
export function isUnderAny(prefixes: string[], key: string): boolean {
  return prefixes.some((prefix) => key.startsWith(prefix))
}

/**
 * Runs `check`, filing whatever fields its 422 named under `at.<field>`.
 *
 * This is what lets a batch reuse the single-document validators — the key
 * grammar, the locale check, the body-matches-type rule — and still answer with
 * `documents.7.content` rather than `content`. Every entry is run, so one call
 * tells the caller about all of their typos instead of the first one.
 *
 * Anything that is not a field error is a real failure and travels on.
 */
export function collectFields<T>(fields: FieldErrors, at: string, check: () => T): T | undefined {
  try {
    return check()
  } catch (err) {
    const named = fieldsOf(err)
    if (!named) throw err
    for (const [field, message] of Object.entries(named)) fields[`${at}.${field}`] = message
    return undefined
  }
}

/**
 * The same re-keying for an error raised mid-transaction, where collecting is
 * no longer possible: the batch is already being abandoned, and the caller
 * still has to be told which entry abandoned it.
 */
export function reindexed(err: unknown, at: string, message: string): unknown {
  const named = fieldsOf(err)
  if (!named) return err
  const fields: FieldErrors = {}
  for (const [field, text] of Object.entries(named)) fields[`${at}.${field}`] = text
  return new FieldValidationException(fields, message)
}

/** The fields a `FieldValidationException` carries, or `null` for anything else. */
function fieldsOf(err: unknown): FieldErrors | null {
  if (!(err instanceof FieldValidationException)) return null
  return (err.getResponse() as FieldErrorBody).fields
}
