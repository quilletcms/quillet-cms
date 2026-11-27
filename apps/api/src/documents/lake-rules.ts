import { isReference } from '../schemas/references'
import { isSchemaKey } from '../schemas/schema-key'
import { InvalidKeyError, indexFolderOf, parseKey } from './key.util'
import { isLakeKey } from './lake-key'

/**
 * What a data lake is allowed to be (design §5.2), with no Nest and no reads.
 *
 * A lake is the json document `_lakes/<name>` whose body maps field names to
 * `{ "$ref": "<copy key>" }`. Two layers live here: `lakeShapeErrors` is the
 * strict one a write must pass, and `readLakeFields` is the tolerant one every
 * reader uses on what is already stored — a body saved before a rule existed,
 * or written past the API, must still be readable rather than a 500.
 */

/**
 * The most fields one lake may hold. A bound on every reader's fan-out — each
 * field is a copy to look up in every locale a caller asks for.
 */
export const MAX_LAKE_FIELDS = 1000

/**
 * A field name: an identifier in every language a site reads its copy from,
 * so `copy.cardDeclined` works without quoting in the generated types.
 */
export const FIELD_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The longest a field name may be. */
export const MAX_FIELD_NAME_LENGTH = 64

/**
 * The one name the pattern allows that cannot be a field: delivery builds its
 * answer as plain objects, where assigning `__proto__` sets a prototype instead
 * of adding a field, so the field would vanish without a word.
 */
const RESERVED_FIELD = '__proto__'

/** Whether `name` can be a field of a lake. */
export function isFieldName(name: string): boolean {
  return (
    name !== RESERVED_FIELD && name.length <= MAX_FIELD_NAME_LENGTH && FIELD_NAME_PATTERN.test(name)
  )
}

/** What a key under `_lakes/` that names no one lake is told. */
export const BAD_LAKE_KEY = 'A data lake lives directly under _lakes/, one segment deep.'

/** What a lake saved as anything but json is told. */
export const LAKE_IS_JSON = 'A data lake is a json document.'

/** What a lake saved in a translation is told: its copies carry the translations. */
export const LAKE_DEFAULT_LOCALE_ONLY = 'A data lake exists only in the default locale.'

/** What a lake that names a schema is told. */
export const LAKE_HAS_NO_SCHEMA = 'A data lake has no schema.'

/** What a lake body that is not a plain object is told. */
export const LAKE_IS_OBJECT = 'A data lake is an object of fields.'

/** What a lake past `MAX_LAKE_FIELDS` is told. */
export const TOO_MANY_LAKE_FIELDS = `A data lake holds at most ${MAX_LAKE_FIELDS} fields.`

/** What a field whose name `isFieldName` refuses is told. */
export const BAD_FIELD_NAME = `Start with a letter or an underscore, then use letters, numbers and underscores — at most ${MAX_FIELD_NAME_LENGTH} characters.`

/**
 * What a field named `__proto__` is told: the pattern allows the name, so
 * `BAD_FIELD_NAME` would tell the author to do what they already did.
 */
export const RESERVED_FIELD_NAME = '"__proto__" is reserved; choose another field name.'

/** What a field whose value is anything but a bare reference is told. */
export const LAKE_FIELD_IS_REFERENCE =
  'A field points at one copy: { "$ref": "<key>" } and nothing else.'

/** What a field pointing at a reserved document is told. */
export const lakeCannotHold = (key: string): string =>
  `"${key}" is not a copy; a data lake cannot hold it.`

/** What a lake name that cannot be a key segment is told. */
export const BAD_LAKE_NAME =
  'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.'

/**
 * Why a lake field may not point at `key`, or `null` when it may (rule 7).
 *
 * A key the grammar refuses gets the grammar's own sentence; an `_index`, a
 * schema and another lake are settings, rules and lists rather than copy. A
 * copy that does not exist yet is fine: a lake is written before its copies as
 * often as after.
 */
function heldKeyError(key: string): string | null {
  try {
    parseKey(key)
  } catch (err) {
    if (err instanceof InvalidKeyError) return err.message
    throw err
  }
  if (indexFolderOf(key) !== null || isSchemaKey(key) || isLakeKey(key)) return lakeCannotHold(key)
  return null
}

/** A body's entries, if it is a plain object at all. */
function entriesOf(body: unknown): [string, unknown][] | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  return Object.entries(body as Record<string, unknown>)
}

/**
 * Everything wrong with a lake body a write is about to store, or `null`.
 *
 * Keyed by path relative to the body — `''` for the body itself, otherwise the
 * field name — so the caller re-keys it under `content` the way every other
 * body refusal is reported. Every bad field is named at once: an author fixing
 * a lake in the form wants the whole list, not one refusal per save.
 */
export function lakeShapeErrors(body: unknown): Record<string, string> | null {
  const entries = entriesOf(body)
  if (entries === null) return { '': LAKE_IS_OBJECT }
  if (entries.length > MAX_LAKE_FIELDS) return { '': TOO_MANY_LAKE_FIELDS }

  // Collected as entries, not assigned: `errors['__proto__'] = …` would set a
  // prototype, and the refusal for that very name would vanish.
  const errors: [string, string][] = []
  for (const [name, value] of entries) {
    if (name === RESERVED_FIELD) {
      errors.push([name, RESERVED_FIELD_NAME])
    } else if (!isFieldName(name)) {
      errors.push([name, BAD_FIELD_NAME])
    } else if (!isReference(value)) {
      errors.push([name, LAKE_FIELD_IS_REFERENCE])
    } else {
      const error = heldKeyError(value.$ref)
      if (error !== null) errors.push([name, error])
    }
  }
  return errors.length > 0 ? Object.fromEntries(errors) : null
}

/** One field of a stored lake, as every reader sees it. */
export type LakeField = {
  name: string
  key: string
  /** `false` when the key fails rule 7: the field is shown, but resolves to nothing. */
  usable: boolean
}

/**
 * The fields of a stored lake body, in body order, without ever throwing.
 *
 * An entry with a bad name or a value that is not a reference is dropped —
 * there is no key to report it by. A reference to a key rule 7 refuses is kept
 * with `usable: false`, so a reader can still say which field is broken.
 * Capped at `MAX_LAKE_FIELDS` entries of the body itself, which bounds the walk
 * over a body no write would have accepted.
 */
export function readLakeFields(body: unknown): LakeField[] {
  const entries = entriesOf(body) ?? []
  const fields: LakeField[] = []
  for (const [name, value] of entries.slice(0, MAX_LAKE_FIELDS)) {
    if (!isFieldName(name) || !isReference(value)) continue
    fields.push({ name, key: value.$ref, usable: heldKeyError(value.$ref) === null })
  }
  return fields
}
