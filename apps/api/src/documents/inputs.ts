import { FieldValidationException } from '../common/errors/field-error'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { InvalidKeyError, isValidKey, parseKey, type ParsedKey } from './key.util'

/** The heading on every 422 the content routes raise. */
export const COULD_NOT_SAVE = 'Could not save the document.'

/**
 * A tag is a URL-safe label, not a sentence.
 *
 * Here rather than beside either caller because both APIs have to agree about
 * it: the management API accepts tags and the delivery API filters by them, and
 * a grammar that drifted between the two would let an editor save a tag no
 * reader could ever filter on.
 */
export const TAG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/** The longest a single tag may be. */
export const MAX_TAG_LENGTH = 64

/** The message a tag the grammar rejects carries, wherever it is rejected. */
export const BAD_TAG =
  'Use lowercase letters, numbers and hyphens, starting with a letter or number.'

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
 * A listing prefix: a slash-terminated folder path, or `''` for everything.
 *
 * Validated through the key grammar rather than pattern-matched here, so a
 * prefix can only ever name a folder a key could actually live in — and the
 * `$gte`/`$lt` range built from it cannot be steered outside the environment.
 */
export function parsePrefix(raw: string | undefined, message: string): string {
  const prefix = raw ?? ''
  if (prefix === '') return ''
  if (prefix.endsWith('/') && isValidKey(prefix.slice(0, -1))) return prefix
  throw new FieldValidationException(
    { prefix: 'Use a folder path ending in a slash, such as docs/guides/.' },
    message,
  )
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
