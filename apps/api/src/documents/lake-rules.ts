import { isReference } from '../schemas/references'
import { isSchemaKey } from '../schemas/schema-key'
import { MAX_FIELDS } from '../schemas/validate'
import { InvalidKeyError, indexFolderOf, parseKey } from './key.util'
import { isLakeKey } from './lake-key'

/**
 * What a data lake is allowed to be (design §5.2), with no Nest and no reads.
 *
 * A lake is the json document `_lakes/<name>` whose body maps paths to
 * `{ "$ref": "<copy key>" }`. A path is dot-separated segments, such as
 * `errors.card-declined`; a path is either a copy or a group of deeper paths,
 * never both. Two layers live here: `lakeShapeErrors` is the strict one a
 * write must pass, and `readLakeFields` is the tolerant one every reader uses
 * on what is already stored — a body saved before a rule existed, or written
 * past the API, must still be readable rather than a 500.
 */

/**
 * The most fields one lake may hold. A bound on every reader's fan-out — each
 * field is a copy to look up in every locale a caller asks for.
 */
export const MAX_LAKE_FIELDS = 10_000

/** One segment of a path: what sits between its dots. */
export const LAKE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/

/** The most segments one path may have. */
export const MAX_LAKE_PATH_DEPTH = 8

/** The longest a path may be, dots included. */
export const MAX_LAKE_PATH_LENGTH = 256

/**
 * The one segment the grammar allows that cannot be part of a path: delivery
 * builds its answer as plain objects, where assigning `__proto__` sets a
 * prototype instead of adding a field, so the field would vanish without a word.
 */
const RESERVED_SEGMENT = '__proto__'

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

/** What a path that `LAKE_PATH_SEGMENT` refuses in any segment is told. */
export const BAD_LAKE_PATH =
  'Use letters, numbers, dashes and underscores, in segments joined by dots — such as errors.card-declined.'

/**
 * What a path with a `__proto__` segment is told: the grammar allows the
 * segment, so `BAD_LAKE_PATH` would tell the author to do what they already did.
 */
export const RESERVED_PATH_SEGMENT =
  '"__proto__" is reserved; choose another name for that segment.'

/** What a path past `MAX_LAKE_PATH_DEPTH` is told. */
export const LAKE_PATH_TOO_DEEP = `A path has at most ${MAX_LAKE_PATH_DEPTH} segments.`

/** What a path past `MAX_LAKE_PATH_LENGTH` is told. */
export const LAKE_PATH_TOO_LONG = `A path is at most ${MAX_LAKE_PATH_LENGTH} characters.`

/** What a path below another entry, which is a copy and so cannot be a group, is told. */
export const lakePathInsideCopy = (path: string, copy: string): string =>
  `"${path}" is inside "${copy}", which is already a copy. A path is a copy or a group, not both.`

/** Why `path` cannot name an entry of a lake, or `null` when it can. */
export function lakePathError(path: string): string | null {
  const segments = path.split('.')
  if (!segments.every((segment) => LAKE_PATH_SEGMENT.test(segment))) return BAD_LAKE_PATH
  if (segments.includes(RESERVED_SEGMENT)) return RESERVED_PATH_SEGMENT
  if (segments.length > MAX_LAKE_PATH_DEPTH) return LAKE_PATH_TOO_DEEP
  if (path.length > MAX_LAKE_PATH_LENGTH) return LAKE_PATH_TOO_LONG
  return null
}

/** Whether `path` can name an entry of a lake. */
export function isLakePath(path: string): boolean {
  return lakePathError(path) === null
}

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

/**
 * The nearest proper prefix of `path` that is one of `paths`, or `null`.
 * `a.b.c` among `a` and `a.b` sits inside `a.b`.
 */
function copyAbove(path: string, paths: ReadonlySet<string>): string | null {
  const segments = path.split('.')
  for (let depth = segments.length - 1; depth > 0; depth--) {
    const prefix = segments.slice(0, depth).join('.')
    if (paths.has(prefix)) return prefix
  }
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
 * entry's path — so the caller re-keys it under `content` the way every other
 * body refusal is reported. The bad entries are named at once, an author fixing
 * a lake in the form wanting the list rather than one refusal per save — the
 * first `MAX_FIELDS` of them in body order, as a schema refusal is capped: a
 * lake of 10,000 bad fields would otherwise be a refusal of megabytes.
 *
 * Per entry the first failing check wins: the path grammar, then sitting
 * inside another entry, then the value, then the key it holds. An entry is a
 * copy whatever its value, so a path below an entry with a bad value is still
 * refused at the longer path, naming the nearest copy above it.
 */
export function lakeShapeErrors(body: unknown): Record<string, string> | null {
  const entries = entriesOf(body)
  if (entries === null) return { '': LAKE_IS_OBJECT }
  if (entries.length > MAX_LAKE_FIELDS) return { '': TOO_MANY_LAKE_FIELDS }

  // Collected as entries, not assigned: `errors['__proto__'] = …` would set a
  // prototype, and the refusal for that very name would vanish.
  const errors: [string, string][] = []
  const paths = new Set(entries.map(([name]) => name).filter(isLakePath))
  for (const [name, value] of entries) {
    if (errors.length >= MAX_FIELDS) break
    const pathError = lakePathError(name)
    const copy = pathError === null ? copyAbove(name, paths) : null
    if (pathError !== null) {
      errors.push([name, pathError])
    } else if (copy !== null) {
      errors.push([name, lakePathInsideCopy(name, copy)])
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
  path: string
  key: string
  /** `false` when the key fails rule 7: the field is shown, but resolves to nothing. */
  usable: boolean
}

/**
 * The fields of a stored lake body, in body order, without ever throwing.
 *
 * An entry with a bad path or a value that is not a reference is dropped —
 * there is no key to report it by. A reference to a key rule 7 refuses is kept
 * with `usable: false`, so a reader can still say which field is broken.
 * A field inside another field is dropped and the outer one kept, whatever the
 * body order — an unusable field still counts as the copy — so what is
 * returned never holds a path that is both a copy and a group. Capped at
 * `MAX_LAKE_FIELDS` entries of the body itself, which bounds the walk over a
 * body no write would have accepted.
 */
export function readLakeFields(body: unknown): LakeField[] {
  const entries = entriesOf(body) ?? []
  const candidates: LakeField[] = []
  for (const [path, value] of entries.slice(0, MAX_LAKE_FIELDS)) {
    if (!isLakePath(path) || !isReference(value)) continue
    candidates.push({ path, key: value.$ref, usable: heldKeyError(value.$ref) === null })
  }
  const paths = new Set(candidates.map((field) => field.path))
  return candidates.filter((field) => copyAbove(field.path, paths) === null)
}
