import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'
import { BAD_SLUG, SLUG_PATTERN } from '../common/slug'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { validateSchemaDocument } from '../schemas/meta-validation'
import { referenceField } from '../schemas/references'
import {
  BAD_SCHEMA_KEY,
  BAD_SCHEMA_NAME,
  SCHEMA_NAME_PATTERN,
  SCHEMA_DEFAULT_LOCALE_ONLY,
  SCHEMAS_PREFIX,
  RESERVED_SCHEMA_NAMES,
  SCHEMA_IS_JSON,
  isSchemaKey,
  isValidSchemaName,
  noSuchSchema,
  reservedSchemaName,
  schemaNameOf,
  typeNameKeyOf,
} from '../schemas/schema-key'
import {
  BAD_SINGLETON_KEY,
  SINGLETON_IS_JSON,
  SINGLETONS_PREFIX,
  isSingletonKey,
  singletonNameOf,
} from '../schemas/singletons'
import { DOCUMENT_TYPES } from './folder-settings'
import { InvalidKeyError, isValidKey, parseKey, type ParsedKey } from './key.util'
import { LAKES_PREFIX, isLakeKey, lakeNameOf } from './lake-key'
import {
  BAD_LAKE_KEY,
  LAKE_DEFAULT_LOCALE_ONLY,
  LAKE_HAS_NO_SCHEMA,
  LAKE_IS_JSON,
  lakeShapeErrors,
} from './lake-rules'

/** The heading on every 422 the content routes raise. */
export const COULD_NOT_SAVE = 'Could not save the document.'

/** The message on a document that is not there, or not there any more. */
export const NO_SUCH_DOCUMENT = 'No such document.'

/**
 * A tag is a URL-safe label, not a sentence — the project slug's grammar, for
 * the project slug's reason. Re-exported rather than re-declared so the
 * management API's `tags` and the delivery API's `?tags=` filter cannot drift.
 */
export const TAG_PATTERN = SLUG_PATTERN

/** The longest a single tag may be. */
export const MAX_TAG_LENGTH = 64

/** The message a tag the grammar rejects carries, wherever it is rejected. */
export const BAD_TAG = BAD_SLUG

/**
 * The wildcard key out of the path.
 *
 * Express 5 (path-to-regexp v8) hands a wildcard back as an array of segments
 * rather than the joined string Express 4 gave, so every handler that takes a
 * key normalises it here — one place, because a handler that forgot would see
 * `docs,guides,intro` and store it.
 */
export function joinKey(raw: unknown): string {
  if (Array.isArray(raw)) return raw.join('/')
  return typeof raw === 'string' ? raw : ''
}

/**
 * `parseKey` with the transport attached.
 *
 * `key.util` is deliberately free of Nest: it is also used by the CLI-facing
 * code paths and by pure tests. This is the one place its error becomes a 422
 * on the `key` field, so every route reports a bad key the same way.
 */
export function parseRequestKey(raw: string, message = COULD_NOT_SAVE): ParsedKey {
  try {
    return parseKey(raw)
  } catch (err) {
    if (err instanceof InvalidKeyError) {
      throw new FieldValidationException({ key: err.message }, message)
    }
    throw err
  }
}

/**
 * The locale a request is addressing: the one it asked for, or the project's
 * default.
 *
 * Defaulting rather than requiring it means a single-locale project never has
 * to say `?locale=en`, and a locale the project does not declare is a 422
 * rather than a document nobody can ever reach again.
 */
export function resolveLocale(
  project: ProjectDocument,
  locale: string | undefined,
  message = COULD_NOT_SAVE,
): string {
  if (locale === undefined || locale === '') return project.defaultLocale
  if (!project.locales.includes(locale)) {
    throw new FieldValidationException(
      { locale: `This project does not have a ${locale} locale.` },
      message,
    )
  }
  return locale
}

/**
 * How deeply a body may nest containers, counting its own root as one.
 *
 * Not a content rule — 64 is far past any shape a page, a schema or a form has
 * — but a bound on the *walks*. Every pass over a body recurses: the reference
 * reader, the string budget, the schema walk and the canonical hash. `JSON.parse`
 * is iterative and will happily build five thousand levels out of about ten
 * kilobytes, well under the body limit, and the first walk to meet it throws a
 * `RangeError`. That is a 500 for a body the caller can still fix, which is the
 * wrong answer twice over.
 */
export const MAX_NESTING_DEPTH = 64

/** What a body past that depth is told, on `content` because it is about the body. */
export const TOO_DEEPLY_NESTED = `Nest at most ${MAX_NESTING_DEPTH} levels.`

/**
 * Refuses a body nested past what the walks can survive.
 *
 * Level by level rather than depth-first, so the guard itself cannot be the
 * recursion that overflows — the one place where "measure it first" has to be
 * written in a different shape from everything it protects. Run in
 * `prepareWrite`, which is before the transaction and before any walk, and so
 * covers a `PUT` and every entry of a `sync/bulk` at once.
 */
export function assertNotTooDeep(content: unknown, message = COULD_NOT_SAVE): void {
  let level = containersIn([content])
  for (let depth = 1; level.length > 0; depth++) {
    if (depth > MAX_NESTING_DEPTH) {
      throw new FieldValidationException({ content: TOO_DEEPLY_NESTED }, message)
    }
    level = containersIn(level.flatMap(childrenOf))
  }
}

/** The objects and arrays among some values; everything else has no depth. */
function containersIn(values: unknown[]): object[] {
  return values.filter((value): value is object => value !== null && typeof value === 'object')
}

/** One container's values, whichever kind of container it is. */
function childrenOf(node: object): unknown[] {
  return Array.isArray(node) ? node : Object.values(node as Record<string, unknown>)
}

/**
 * Everything a write to the reserved `_schemas/` folder has to satisfy before
 * the database is asked anything.
 *
 * A no-op for every other key, and for the folder's own `_index`: that is
 * folder settings, which the whole tree already understands. What is left is a
 * schema document, and the rules below are the ones an author can fix in the
 * form — the key names one schema, the body is json, the schema is not a
 * translation, and the body is a JSON Schema this API can safely compile.
 *
 * Here rather than in the service so `sync/bulk` gets all of it per entry,
 * re-keyed as `documents.N.…` by the batch's own reindexing. The two rules that
 * are missing need to read the environment: the type-name collision, and a
 * reserved name (`assertNameNotReserved`), which is refused only on creation.
 */
export function assertSchemaDocument(
  parsed: ParsedKey,
  locale: string,
  project: ProjectDocument,
  input: { type: string; content?: unknown },
): void {
  if (!isSchemaKey(parsed.key) || parsed.isIndex) return

  const name = schemaNameOf(parsed.key)
  if (name === null) {
    throw new FieldValidationException({ key: BAD_SCHEMA_KEY }, COULD_NOT_SAVE)
  }
  if (input.type !== 'json') {
    throw new FieldValidationException({ type: SCHEMA_IS_JSON }, COULD_NOT_SAVE)
  }
  if (locale !== project.defaultLocale) {
    throw new FieldValidationException({ locale: SCHEMA_DEFAULT_LOCALE_ONLY }, COULD_NOT_SAVE)
  }

  const fields = validateSchemaDocument(input.content)
  if (fields) throw new FieldValidationException(fields, COULD_NOT_SAVE)
}

/**
 * Refuses a schema name the type generator needs for itself — when the write
 * would create the schema, and only then.
 *
 * `exists` is whether `_schemas/<name>` is live in this environment, which is
 * why this runs in `writeInSession` once the row has been read rather than in
 * `assertSchemaDocument`; a deleted row counts as absent, so a revive is a
 * create, as under `_singletons/`. A name that became reserved after a
 * component took it does not strand that component (design §16): every save
 * of it, a push and a promotion carrying it included, was refused, while the
 * generator already gives way to it (`Lakes2`).
 *
 * By the *type name* each would generate rather than by the name as written:
 * `resolvedasset` and `resolved-asset` both become `ResolvedAsset`, so a name
 * compared literally would be reserved in one spelling and free in the other
 * — and the free one shadows the generator's own declaration in the
 * consumer's project. The collision rule this API already applies to two
 * authors' names (`assertTypeNameFree`), applied to the generator's.
 */
export function assertNameNotReserved(name: string, exists: boolean): void {
  if (exists) return
  const shadowsGenerated = RESERVED_SCHEMA_NAMES.some(
    (candidate) => typeNameKeyOf(candidate) === typeNameKeyOf(name),
  )
  if (shadowsGenerated) {
    throw new FieldValidationException({ key: reservedSchemaName(name) }, COULD_NOT_SAVE)
  }
}

/**
 * The half of the `_singletons/` rule that needs nothing read: the key names
 * exactly one component, and the document is json.
 *
 * Whether that component *exists* and carries `singleton: true` is a question
 * about the environment, so it lives in `writeInSession` with every other
 * refusal that reads one (§8.6). The spec puts the whole rule in
 * `prepareWrite`; this is the half that can be there.
 *
 * A no-op for the folder's own `_index`, exactly as `assertSchemaDocument` is:
 * that is folder settings, which the whole tree already understands.
 */
export function assertSingletonKey(parsed: ParsedKey, input: { type: string }): void {
  if (!isSingletonKey(parsed.key) || parsed.isIndex) return
  if (singletonNameOf(parsed.key) === null) {
    throw new FieldValidationException({ key: BAD_SINGLETON_KEY }, COULD_NOT_SAVE)
  }
  if (input.type !== 'json') {
    throw new FieldValidationException({ type: SINGLETON_IS_JSON }, COULD_NOT_SAVE)
  }
}

/**
 * Everything a write to the reserved `_lakes/` folder has to satisfy (design
 * §5.2): the key names one lake, the document is json, it is not a
 * translation, it names no schema, and its body is a map of field names to
 * bare references a lake may hold.
 *
 * All of it pure, so all of it is here — `sync/bulk` gets the same refusals
 * per entry, re-keyed as `documents.N.…`. A no-op for the folder's own
 * `_index`, exactly as `assertSchemaDocument` is: that is folder settings.
 *
 * `schema` is refused only when it names one: `null` is "inherit", and the
 * folder's default is inert here (`folderDefaultsApplyTo`), so it binds
 * nothing either way.
 */
export function assertLakeDocument(
  parsed: ParsedKey,
  locale: string,
  project: ProjectDocument,
  input: { type: string; content?: unknown; schema?: string | null },
): void {
  if (!isLakeKey(parsed.key) || parsed.isIndex) return
  if (lakeNameOf(parsed.key) === null) {
    throw new FieldValidationException({ key: BAD_LAKE_KEY }, COULD_NOT_SAVE)
  }
  if (input.type !== 'json') {
    throw new FieldValidationException({ type: LAKE_IS_JSON }, COULD_NOT_SAVE)
  }
  if (locale !== project.defaultLocale) {
    throw new FieldValidationException({ locale: LAKE_DEFAULT_LOCALE_ONLY }, COULD_NOT_SAVE)
  }
  if (input.schema !== undefined && input.schema !== null) {
    throw new FieldValidationException({ schema: LAKE_HAS_NO_SCHEMA }, COULD_NOT_SAVE)
  }

  const errors = lakeShapeErrors(input.content)
  if (errors === null) return
  const fields = Object.fromEntries(
    Object.entries(errors).map(([path, message]) => [referenceField(path), message]),
  )
  throw new FieldValidationException(fields, COULD_NOT_SAVE)
}

/** What a prefix that names no folder is told, wherever it is rejected. */
export const BAD_PREFIX = 'Use a folder path ending in a slash, such as docs/guides/.'

/**
 * Whether `raw` is a folder path: slash-terminated, or `''` for everything.
 *
 * Validated through the key grammar rather than pattern-matched here, so a
 * prefix can only ever name a folder a key could actually live in — and the
 * `$gte`/`$lt` range built from it cannot be steered outside the environment.
 *
 * `_schemas/`, `_singletons/` and `_lakes/` are the folders that have to be
 * named rather than derived: the grammar refuses the bare segment on purpose,
 * so that nothing can be stored *at* it, and that is exactly what stops the
 * folder from being spellable as a prefix. All three are real folders with real
 * documents in them, so a listing, a sync scope, a promotion scope and a
 * delivery listing must all be able to say so.
 */
export function isFolderPrefix(raw: string): boolean {
  if (raw === SCHEMAS_PREFIX || raw === SINGLETONS_PREFIX || raw === LAKES_PREFIX) return true
  return raw === '' || (raw.endsWith('/') && isValidKey(raw.slice(0, -1)))
}

/** A listing prefix, or a 422 on the `prefix` field. */
export function parsePrefix(raw: string | undefined, message: string): string {
  const prefix = raw ?? ''
  if (isFolderPrefix(prefix)) return prefix
  throw new FieldValidationException({ prefix: BAD_PREFIX }, message)
}

/** Where a page of a listing left off. Ordered by key, then by locale. */
export type ListCursor = { key: string; locale: string }

/**
 * The cursor is opaque on purpose — it encodes both the key *and* the locale.
 *
 * One key holds every translation of a document, so a cursor that remembered
 * only the key would have to resume strictly after it and would skip whichever
 * locales of that key fell on the far side of the page boundary. Base64url
 * because it travels in a query string.
 */
export function encodeCursor(cursor: ListCursor): string {
  return Buffer.from(JSON.stringify([cursor.key, cursor.locale])).toString('base64url')
}

/** The inverse, refusing anything this API did not hand out. */
export function decodeCursor(raw: string | undefined, message: string): ListCursor | null {
  if (raw === undefined || raw === '') return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { key: parsed[0], locale: parsed[1] }
    }
  } catch {
    // Falls through to the same answer: a cursor is ours or it is nothing.
  }
  throw new FieldValidationException(
    { cursor: 'Use the cursor from the previous page, or leave it out to start again.' },
    message,
  )
}

/**
 * Where a page of a history left off: the version number it stopped at.
 *
 * Its own pair rather than `encodeCursor`'s, which carries a key and a locale:
 * a history is one document's, already narrowed by both, and keyset on
 * `number` descending is the whole of its ordering. Base64url because it
 * travels in a query string, and opaque because a client that parsed it would
 * be depending on an ordering we may yet change.
 */
export function encodeVersionCursor(number: number): string {
  return Buffer.from(String(number)).toString('base64url')
}

/**
 * The one spelling `encodeVersionCursor` emits: a version number, in decimal,
 * with no sign, no exponent, no padding and no surrounding space.
 *
 * The decoded *string* is tested rather than the number it parses to, because
 * both `Buffer.from(…, 'base64url')` and `Number()` are lenient: `1e3`, `" 5 "`,
 * `0x10` and `+5` all become perfectly good integers, and not one of them is a
 * cursor this API ever handed out. Sixteen digits is far past any version
 * number and comfortably inside `Number.MAX_SAFE_INTEGER`, so a decoded cursor
 * is always a number that can be compared.
 */
const VERSION_CURSOR = /^[1-9][0-9]{0,15}$/

/** The inverse, refusing anything this API did not hand out. */
export function decodeVersionCursor(raw: string | undefined, message: string): number | null {
  if (raw === undefined || raw === '') return null
  const decoded = Buffer.from(raw, 'base64url').toString('utf8')
  if (VERSION_CURSOR.test(decoded)) return Number(decoded)
  throw new FieldValidationException(
    { cursor: 'Use the cursor from the previous page, or leave it out to start again.' },
    message,
  )
}

/**
 * Everything a request may say about a document's body and its metadata.
 *
 * One schema for both surfaces: `PUT /documents/*key` takes it as the whole
 * body, and the CLI's `sync/bulk` takes it once per entry with a `key` and a
 * `locale` alongside. Two copies would drift on the first field either of them
 * gained, and the CLI would quietly stop being able to push something the
 * dashboard could save.
 */
export const documentBodySchema = z.object({
  type: z.enum(DOCUMENT_TYPES, `Choose one of: ${DOCUMENT_TYPES.join(', ')}.`),
  // Checked against `type` in the service, where the document's existing type
  // is also known: an object body is right for one type and wrong for another,
  // which is a relationship between two fields rather than a shape.
  content: z.unknown(),
  title: z.string().trim().max(200, 'Use at most 200 characters.').nullable().optional(),
  order: z.number('Enter a whole number.').int('Enter a whole number.').optional(),
  tags: z
    .array(
      z
        .string('Use lowercase letters, numbers and hyphens.')
        .trim()
        .toLowerCase()
        .regex(TAG_PATTERN, BAD_TAG)
        .max(MAX_TAG_LENGTH, `Use at most ${MAX_TAG_LENGTH} characters.`),
    )
    .max(32, 'Use at most 32 tags.')
    // Deduplicated rather than refused: the same tag twice is a slip with an
    // obvious intent, and it changes nothing about what the document means.
    .transform((tags) => [...new Set(tags)])
    .optional(),
  // `null` is a value here, not an absence: it means "go back to inheriting
  // from the folder", which is a different instruction from saying nothing.
  searchable: z.boolean('Choose yes or no.').nullable().optional(),
  // The grammar only. `isValidSchemaName` is the rule — it also refuses a name
  // too long to address the `_schemas/<name>` it would have to live at — and
  // the `regex` beside it is there so the emitted OpenAPI still publishes the
  // shape a client can check before sending. Whether this project *has* a
  // schema by that name, and whether this document may have one at all, are
  // questions for the service: one needs the environment and the other needs
  // the document's stored type.
  schema: z
    .string(BAD_SCHEMA_NAME)
    .trim()
    .regex(SCHEMA_NAME_PATTERN, BAD_SCHEMA_NAME)
    .refine(isValidSchemaName, BAD_SCHEMA_NAME)
    .nullable()
    .optional(),
  message: z.string().trim().max(500, 'Use at most 500 characters.').optional(),
})

/**
 * A save refused because the schema the body would be measured against is not
 * in this environment.
 *
 * A subclass rather than a bare `FieldValidationException` so a caller that
 * re-words the refusal reads the name off the exception. A promotion says
 * which environment lacks it and that promoting `_schemas/<name>` in the same
 * call is the fix (§8.3) — and the name it needs is the **effective** schema's,
 * which is this one. Recovering it by matching the English sentence was the
 * alternative, and a sentence is not an interface.
 *
 * The body is unchanged: the same field and the same message a save has always
 * answered.
 */
export class NoSuchSchemaException extends FieldValidationException {
  constructor(
    readonly schemaName: string,
    message = COULD_NOT_SAVE,
  ) {
    super({ schema: noSuchSchema(schemaName) }, message)
  }
}

/**
 * A save refused because the document already at this key is another type.
 *
 * `currentType` is carried for the same reason `schemaName` is: a promotion
 * names both environments and both types (§8.6), and the type being replaced is
 * something only this refusal knows.
 */
export class TypeConflictException extends FieldValidationException {
  constructor(
    readonly currentType: string,
    message = COULD_NOT_SAVE,
  ) {
    super(
      {
        type: `This document is ${currentType}. Delete it and create a new one to change its type.`,
      },
      message,
    )
  }
}
