import { z } from 'zod'
import {
  FieldValidationException,
  type FieldErrorBody,
  type FieldErrors,
} from '../common/errors/field-error'
import { CONTENT_HASH_PATTERN } from '../documents/content-hash'
import { BAD_PREFIX, documentBodySchema, isFolderPrefix } from '../documents/inputs'
import type { ProjectDocument } from '../projects/schemas/project.schema'

/** The heading on every 422 the CLI's compare route raises. */
export const COULD_NOT_DIFF = 'Could not compare the documents.'

/** The heading on every 422 the CLI's push route raises. */
export const COULD_NOT_PUSH = 'Could not apply the batch.'

/**
 * How many folders one compare may claim.
 *
 * A scope entry is a folder the caller's working copy manages, and fifty is far
 * past any real `quillet.json` while keeping the `$or` this turns into a range
 * scan rather than a query plan nobody can read.
 */
export const MAX_SCOPE_ENTRIES = 50

/**
 * How many locales one folder of the scope may name.
 *
 * A project with more locales than this exists, but a checkout responsible for
 * sixty-four of them at once is listing them to say "all of them" — which is
 * what leaving `locales` out already says, in one field instead of sixty-five.
 */
export const MAX_SCOPE_LOCALES = 64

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

/** What an entry whose hash is not one of ours is told. */
const BAD_HASH = 'Send the 64-character hash from the lock file.'

/**
 * One pattern for the three fields that carry a content hash — a compare's
 * `hash` and `lockHash`, and a push's `baseHash` — and it is the one
 * `contentHash` itself publishes, because all three are compared against a
 * value that function produced: a string that could never equal one is a broken
 * client rather than a document that differs.
 */
const hashSchema = z.string(BAD_HASH).regex(CONTENT_HASH_PATTERN, BAD_HASH)

const localEntrySchema = z.object({
  // Every key here is checked against the key grammar in the service, which is
  // also where a key arriving from any other route is checked.
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  hash: hashSchema,
  lockHash: hashSchema.optional(),
  lockVersion: z.number('Enter a whole number.').int('Enter a whole number.').optional(),
})

/**
 * One folder a working copy manages, optionally in some of its locales only.
 *
 * Mirrors the CLI's `sync: [{ prefix, locales }]` (spec §7.1) entry for entry:
 * the server is told exactly what the checkout is responsible for, so "absent
 * locally" can be distinguished from "not this repository's concern" — in
 * both dimensions.
 */
export const syncScopeSchema = z.object({
  prefix: z.string(BAD_PREFIX),
  locales: z
    .array(z.string('Name a locale.'), 'Name the locales, or leave this out for all of them.')
    .min(1, 'Name at least one locale, or leave this out for all of them.')
    .max(MAX_SCOPE_LOCALES, `Name at most ${MAX_SCOPE_LOCALES} locales.`)
    .optional(),
})

export type SyncScope = z.infer<typeof syncScopeSchema>

const scopeArray = z
  .array(syncScopeSchema, 'Name the folders this working copy manages.')
  .max(MAX_SCOPE_ENTRIES, `Name at most ${MAX_SCOPE_ENTRIES} folders.`)

export const diffSchema = z.object({
  scope: scopeArray.min(1, 'Name at least one folder, or "" for the whole project.'),
  documents: z
    .array(localEntrySchema, 'Send the documents this working copy holds.')
    .max(MAX_DIFF_DOCUMENTS, `Send at most ${MAX_DIFF_DOCUMENTS} documents at a time.`),
})

/** A compare, as the body says it. Key grammar and locales settled in the service. */
export type DiffInput = z.infer<typeof diffSchema>

/**
 * The head an entry believes it is changing: a `contentHash` as `sync/diff`
 * reports it, or `null` for "there must be no document here yet".
 *
 * Optional, and the three states are three different instructions: a hash is
 * "only if the server still holds this", `null` is "only if it holds nothing",
 * and leaving it out is "whatever is there, overwrite it" — which is what
 * `push --force` sends.
 *
 * The same three states read one way on a write and another on a deletion,
 * because the assertion is the same and what follows it is not. On a document,
 * `null` means "there must be no live document here" and the write creates
 * one. On a deletion it means "there must be nothing here to delete", which is
 * an assertion satisfied only by the case where the deletion has nothing to do
 * — so it is a no-op that answers `not-found` whenever it is honoured at all.
 * A CLI has no reason to send it; it is accepted rather than special-cased so
 * that one base-checking path serves both halves of a batch.
 */
const baseHashSchema = hashSchema.nullable().optional()

/** One document to remove. See `baseHashSchema` for what a base means here. */
const deletionSchema = z.object({
  key: z.string('Name the document to delete.'),
  locale: z.string().optional(),
  baseHash: baseHashSchema,
})

export const bulkSchema = z.object({
  /**
   * Optional: when present, every entry and deletion must fall inside it.
   *
   * Present-but-empty is refused rather than honoured: it covers nothing, so
   * every entry of the push would be outside it — a config that claims no
   * folders is a mistake in `quillet.config.ts`, not an instruction to refuse
   * the batch key by key.
   */
  scope: scopeArray.min(1, 'Name at least one folder, or leave the scope out.').optional(),
  documents: documentBodySchema
    .extend({
      key: z.string('Name the document.'),
      locale: z.string().optional(),
      baseHash: baseHashSchema,
    })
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

/** What a document outside every folder of the scope is told. */
export const OUTSIDE_PREFIXES = 'This document is outside the folders you named.'

/** What a document inside one of them, but in a locale it does not cover, is told. */
export const OUTSIDE_LOCALES = 'This locale is outside the scope you named.'

/** What the second entry naming a document already in the push is told. */
export const DUPLICATE_ENTRY = 'This document is already in this push; send it once.'

/**
 * The scope, with every prefix and locale checked — a 422 names each bad entry.
 *
 * Checked before the documents are, because the documents are checked *against*
 * it: a compare whose scope is wrong cannot say anything useful about whether a
 * key falls inside it.
 */
export function parseScope(
  project: ProjectDocument,
  raw: SyncScope[],
  message: string,
): SyncScope[] {
  const fields: FieldErrors = {}
  raw.forEach((entry, index) => {
    if (!isFolderPrefix(entry.prefix)) fields[`scope.${index}.prefix`] = BAD_PREFIX
    const unknown = entry.locales?.find((locale) => !project.locales.includes(locale))
    if (unknown !== undefined) {
      fields[`scope.${index}.locales`] = `This project does not have a ${unknown} locale.`
    }
  })
  if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, message)
  return raw
}

/**
 * Whether some scope entry covers this key in this locale.
 *
 * `some`, so two entries for one prefix widen each other rather than fight: a
 * config that names `landing/` for `en` and again for `de` manages both, which
 * is the only reading that does not make the order of the list matter.
 */
export function inScope(scope: SyncScope[], key: string, locale: string): boolean {
  return scope.some(
    (entry) => key.startsWith(entry.prefix) && (!entry.locales || entry.locales.includes(locale)),
  )
}

/** Whether some scope entry covers this key in *any* locale — the folder half of `inScope`. */
export function underAnyPrefix(scope: SyncScope[], key: string): boolean {
  return scope.some((entry) => key.startsWith(entry.prefix))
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
