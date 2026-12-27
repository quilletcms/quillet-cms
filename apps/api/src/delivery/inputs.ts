import { NotFoundException } from '@nestjs/common'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import {
  BAD_TAG,
  MAX_TAG_LENGTH,
  TAG_PATTERN,
  isFolderPrefix,
  resolveLocale,
} from '../documents/inputs'
import { InvalidKeyError, parseKey } from '../documents/key.util'
import { isLakeKey, isValidLakeName } from '../documents/lake-key'
import { DEFAULT_REF_DEPTH, MAX_REF_DEPTH } from '../documents/resolved'
import { isSchemaKey } from '../schemas/schema-key'
import type { ProjectDocument } from '../projects/schemas/project.schema'

/** The heading on a 422 from the delivery API. */
export const COULD_NOT_READ = 'Could not read the content.'
export const COULD_NOT_LIST = 'Could not list the content.'
export const COULD_NOT_SEARCH = 'Could not search the content.'

/** What a search asking for a draft or an instant is told (§6.5). */
export const SEARCH_ONLY_PUBLISHED = 'Search covers published content only.'

/** What a data lake read asking for a draft or an instant is told. */
export const LAKE_ONLY_PUBLISHED = 'A data lake is served as published only.'

/** The most results one request may ask for. */
export const MAX_SEARCH_LIMIT = 50

/** How far into the ranking a caller may reach at all (§6.2). */
export const MAX_SEARCH_REACH = 200

/** How many characters a query may be, after trimming. */
const MAX_QUERY_LENGTH = 200

/** What a request asking for both a preview and an instant is told (§6). */
export const BOTH_PREVIEW_AND_AT = 'Choose a preview or an instant, not both.'

/**
 * The one 404 this API gives.
 *
 * A key the grammar rejects, a folder's `_index`, a document that was never
 * published and a document that does not exist all answer with this. On the
 * management API a malformed key is a 422 that says exactly what is wrong with
 * it, because the caller is an editor who has to fix it; here the caller is the
 * public, and describing the grammar of a key would describe how to go looking
 * for the ones nobody linked to.
 */
export const NOT_FOUND = 'Not found.'

/** The deepest a listing may reach below its prefix. */
export const MAX_DEPTH = 10

/**
 * How many tags one filter may name.
 *
 * Below the 32 a document may *carry*, because a filter naming more tags than
 * any single document holds can only ever match nothing — and because every
 * distinct filter is a cache entry of its own.
 */
const MAX_TAGS = 16

/**
 * An ISO 8601 instant: a date, optionally a time, optionally an offset.
 *
 * A regular expression in front of `new Date` because `new Date` accepts far
 * more than ISO 8601 — `"12/25/2020"`, `"Dec 2020"`, and a pile of
 * implementation-defined spellings — and a query parameter that means "what was
 * live at this instant" has to mean one thing in every client's timezone.
 */
const ISO_8601 = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/

/** What the content endpoint accepts. */
export type ContentQuery = {
  locale: string
  at: Date | null
  /** How many levels of references to inline: 0 to `MAX_REF_DEPTH`. */
  refs: number
  /** The preview token as it was given, unverified — or `null` for a published read. */
  preview: string | null
}

/** What the list endpoint accepts, once every parameter is settled. */
export type ListQuery = {
  /** Slash-terminated, or `''` for the whole environment. */
  prefix: string
  depth: number
  locale: string
  /** Lowercased, deduplicated and sorted, so two spellings share a cache entry. */
  tags: string[]
  at: Date | null
  /** The preview token as it was given, unverified — or `null` for a published listing. */
  preview: string | null
  /** The limited folders the asking key may not read, whose documents are left out. */
  denied: readonly string[]
}

/** What the search endpoint accepts, once every parameter is settled. */
export type SearchQuery = {
  /** Trimmed, 1 to 200 characters, and passed to Mongo as a **value** (§11). */
  q: string
  locale: string
  /** Slash-terminated, or `''` for the whole environment. */
  prefix: string
  /** Lowercased, deduplicated and sorted, so two spellings share a cache entry. */
  tags: string[]
  limit: number
  offset: number
  /** The limited folders the asking key may not read, whose pages are left out. */
  denied: readonly string[]
}

/**
 * Exported so the OpenAPI document describes exactly what the route parses.
 *
 * The two are the same object: a hand-written parameter list beside a schema is
 * a second copy that stops agreeing with the first the moment either moves.
 */
export const contentQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to resolve into. Defaults to the project’s default.' }),
  at: z
    .string()
    .optional()
    .meta({ description: 'An ISO 8601 instant: what was live then. Never cached.' }),
  preview: z
    .string()
    .optional()
    .meta({
      description:
        'A preview token from `POST …/envs/{env}/preview-tokens`: answers the draft ' +
        'instead of the published version. Never cached, and not combinable with `at`.',
    }),
  refs: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_REF_DEPTH : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 0 && value <= MAX_REF_DEPTH,
      `Ask for between 0 and ${MAX_REF_DEPTH} levels.`,
    )
    .meta({
      description:
        `How many levels of \`{ "$ref": … }\` to inline: 0 to ${MAX_REF_DEPTH}, ` +
        `${DEFAULT_REF_DEPTH} by default. 0 leaves every reference as it is written.`,
    }),
})

export const listQuerySchema = z.object({
  prefix: z
    .string()
    .optional()
    .meta({ description: 'A slash-terminated folder path, or omitted for the whole environment.' }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to resolve into. Defaults to the project’s default.' }),
  at: z
    .string()
    .optional()
    .meta({ description: 'An ISO 8601 instant: what was live then. Never cached.' }),
  preview: z
    .string()
    .optional()
    .meta({
      description:
        'A preview token from `POST …/envs/{env}/preview-tokens`: answers the draft ' +
        'instead of the published version. Never cached, and not combinable with `at`.',
    }),
  tags: z
    .string()
    .optional()
    .meta({ description: 'Comma-separated. An item must carry every one of them.' }),
  depth: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? 1 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_DEPTH,
      `Ask for between 1 and ${MAX_DEPTH} levels.`,
    )
    .meta({ description: `How many levels below the prefix to reach: 1 to ${MAX_DEPTH}.` }),
})

export const searchQuerySchema = z.object({
  // Not `.optional()`, unlike every other parameter here: the route refuses a
  // request without it, so a contract that called it optional would describe a
  // call that cannot succeed. The message is the one §6.1 names, because a
  // missing `q` reaches zod rather than the check below.
  // `.max` here as well as on the trimmed `q` below, with the same sentence:
  // this one is what publishes `maxLength` in the contract, and the handler's
  // is the one that measures the string a search actually runs on.
  q: z
    .string('Enter something to search for.')
    .trim()
    .max(MAX_QUERY_LENGTH, `Use at most ${MAX_QUERY_LENGTH} characters.`)
    .meta({
      description:
        'What to search for. Mongo’s own grammar works inside it — `"a phrase"` and ' +
        '`-excluded` — and it is never read as a regular expression. 1 to 200 characters.',
    }),
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to search in. Defaults to the project’s default.' }),
  prefix: z
    .string()
    .optional()
    .meta({ description: 'A slash-terminated folder path: only documents under it.' }),
  tags: z
    .string()
    .optional()
    .meta({ description: 'Comma-separated. A document must carry every one of them.' }),
  preview: z
    .string()
    .optional()
    .meta({ description: 'Refused: search covers published content only.' }),
  at: z
    .string()
    .optional()
    .meta({ description: 'Refused: the index stores one state, the present.' }),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? 10 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_SEARCH_LIMIT,
      `Ask for between 1 and ${MAX_SEARCH_LIMIT} results.`,
    )
    .meta({ description: `How many results to answer: 1 to ${MAX_SEARCH_LIMIT}, 10 by default.` }),
  offset: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? 0 : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 0,
      `Search reaches the first ${MAX_SEARCH_REACH} results.`,
    )
    .meta({
      description: `Where to start, 0-based. \`offset + limit\` may not exceed ${MAX_SEARCH_REACH}.`,
    }),
})

export const lakeQuerySchema = z.object({
  locale: z
    .string()
    .optional()
    .meta({ description: 'The locale to resolve into. Defaults to the project’s default.' }),
  preview: z
    .string()
    .optional()
    .meta({ description: 'Refused: a data lake is served as published only.' }),
  at: z
    .string()
    .optional()
    .meta({ description: 'Refused: a data lake is served as published only.' }),
})

/** `?locale=&at=`, checked against the project. */
export function parseContentQuery(project: ProjectDocument, raw: unknown): ContentQuery {
  const parsed = contentQuerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_READ)
  }
  const preview = parseToken(parsed.data.preview)
  const at = parseAt(parsed.data.at, COULD_NOT_READ)
  assertOneOrTheOther(preview, at, COULD_NOT_READ)
  return {
    locale: resolveLocale(project, parsed.data.locale, COULD_NOT_READ),
    at,
    refs: parsed.data.refs,
    preview,
  }
}

/**
 * `?prefix=&depth=&locale=&tags=&at=`, checked against the project. The denied
 * folders are the key's rather than the query's, so the handler adds them.
 */
export function parseListQuery(project: ProjectDocument, raw: unknown): Omit<ListQuery, 'denied'> {
  const parsed = listQuerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST)
  }
  const preview = parseToken(parsed.data.preview)
  const at = parseAt(parsed.data.at, COULD_NOT_LIST)
  assertOneOrTheOther(preview, at, COULD_NOT_LIST)
  return {
    prefix: parsePrefix(parsed.data.prefix),
    depth: parsed.data.depth,
    locale: resolveLocale(project, parsed.data.locale, COULD_NOT_LIST),
    tags: parseTags(parsed.data.tags, COULD_NOT_LIST),
    at,
    preview,
  }
}

/**
 * `?q=&locale=&prefix=&tags=&limit=&offset=`, checked against the project. The
 * denied folders are the key's, added by the handler as a listing's are.
 */
export function parseSearchQuery(
  project: ProjectDocument,
  raw: unknown,
): Omit<SearchQuery, 'denied'> {
  // Before anything else the query says — and before it is even parsed, so a
  // request that is wrong in two ways is told this first. A token that opens
  // one document's draft is not a licence to search every draft in the
  // environment, and "what was live at an instant" is a question an index that
  // stores only the present cannot answer without lying: neither is a
  // parameter to be corrected alongside a bad `limit`, it is a question this
  // route does not answer.
  //
  // Read off the raw query rather than off a parsed one for that reason, and
  // so a repeated `?preview=a&preview=b` — which Express hands over as an
  // array — gets this sentence rather than a type complaint. An *empty*
  // parameter is read as absent, exactly as `parseToken` and `parseAt` read it
  // on the other two routes: a client assembling a query string from optional
  // values writes the parameter for a value it does not have.
  const given = raw as Record<string, unknown> | null | undefined
  for (const name of ['preview', 'at'] as const) {
    const value = given?.[name]
    if (value !== undefined && value !== '') {
      throw new FieldValidationException({ [name]: SEARCH_ONLY_PUBLISHED }, COULD_NOT_SEARCH)
    }
  }

  const parsed = searchQuerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SEARCH)
  }

  const q = parsed.data.q.trim()
  if (q === '') {
    throw new FieldValidationException({ q: 'Enter something to search for.' }, COULD_NOT_SEARCH)
  }
  if (q.length > MAX_QUERY_LENGTH) {
    throw new FieldValidationException(
      { q: `Use at most ${MAX_QUERY_LENGTH} characters.` },
      COULD_NOT_SEARCH,
    )
  }
  // Two fields related to each other, which zod cannot express on either one:
  // keyed on `offset`, because `limit` is the parameter a caller meant and
  // `offset` is the one they have to move.
  if (parsed.data.offset + parsed.data.limit > MAX_SEARCH_REACH) {
    throw new FieldValidationException(
      { offset: `Search reaches the first ${MAX_SEARCH_REACH} results.` },
      COULD_NOT_SEARCH,
    )
  }

  return {
    q,
    locale: resolveLocale(project, parsed.data.locale, COULD_NOT_SEARCH),
    // The same grammar `list` uses, shared rather than restated: `_index` and
    // `_schemas/…` have no entries at all, so `?prefix=_schemas/` is a
    // well-formed question with an empty answer, exactly as it is there.
    prefix: parsePrefix(parsed.data.prefix),
    tags: parseTags(parsed.data.tags, COULD_NOT_SEARCH),
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  }
}

/**
 * `?locale=` for a data lake, checked against the project.
 *
 * `preview` and `at` are refused before anything is parsed, exactly as
 * `parseSearchQuery` refuses them and for its reasons: a lake is many copies
 * served as one, a preview token opens one document's draft and not every copy
 * a lake happens to hold, and a pinned read would be a timeline walk per copy
 * that nothing could cache. Read off the raw query so a repeated parameter gets
 * this sentence too, and an empty one is read as absent.
 */
export function parseLakeQuery(project: ProjectDocument, raw: unknown): { locale: string } {
  const given = raw as Record<string, unknown> | null | undefined
  for (const name of ['preview', 'at'] as const) {
    const value = given?.[name]
    if (value !== undefined && value !== '') {
      throw new FieldValidationException({ [name]: LAKE_ONLY_PUBLISHED }, COULD_NOT_READ)
    }
  }

  const parsed = lakeQuerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_READ)
  }
  return { locale: resolveLocale(project, parsed.data.locale, COULD_NOT_READ) }
}

/**
 * A lake's name out of the path, or a 404.
 *
 * The 404 every malformed key gets on this surface, for the reason `NOT_FOUND`
 * gives: describing the grammar of a name to the public would describe how to
 * go looking for the lakes nobody linked to. `_index` is the folder's settings
 * and is refused with the rest.
 */
export function parseLakeName(raw: string): string {
  if (!isValidLakeName(raw)) throw new NotFoundException(NOT_FOUND)
  return raw
}

/**
 * `?preview=` as a token, or `null` for a published read.
 *
 * Nothing is verified here — that is the controller's, because it needs the
 * project and the environment the guard resolved to compare against. An empty
 * parameter is read as absent, exactly as an empty `at=` or `refs=` is: a
 * client assembling a query string from optional values writes `preview=` for
 * a value it does not have, and refusing that would be refusing a published
 * read for a token nobody offered.
 */
function parseToken(raw: string | undefined): string | null {
  return raw === undefined || raw === '' ? null : raw
}

/**
 * A preview and an instant together are refused, on `preview`.
 *
 * They are two different answers to "which version": one is the draft, the
 * other is what was live at an instant, and serving either would be answering
 * a question that was not asked. Keyed on `preview` rather than on `at`: `at`
 * is the parameter that has always been there, and the one a caller removes is
 * the one they just added.
 */
function assertOneOrTheOther(preview: string | null, at: Date | null, message: string): void {
  if (preview !== null && at !== null) {
    throw new FieldValidationException({ preview: BOTH_PREVIEW_AND_AT }, message)
  }
}

/**
 * The key out of the path, or a 404.
 *
 * `_index` is a folder's settings, not content. It is reachable through the
 * management API and through the `folders` of a listing, and serving it here
 * would put a project's `syncSource` and `searchable` rules on the public web.
 */
export function parseDeliveryKey(raw: string): string {
  try {
    const parsed = parseKey(raw)
    // All reserved: a folder's settings, the environment's schemas and its data
    // lakes are not content (a lake is a map of references, served by its own
    // route), and a delivery client asking for any of them is told the same
    // thing as one asking for a key that does not exist.
    if (parsed.isIndex || isSchemaKey(parsed.key) || isLakeKey(parsed.key)) {
      throw new NotFoundException(NOT_FOUND)
    }
    return parsed.key
  } catch (err) {
    if (err instanceof InvalidKeyError) throw new NotFoundException(NOT_FOUND)
    throw err
  }
}

/**
 * A listing prefix: a slash-terminated folder path, or `''` for everything.
 *
 * The management API's rule, shared rather than restated: a prefix can only
 * ever name a folder a key could actually live in, so the range scan built from
 * it cannot be steered outside the environment, and the two surfaces cannot
 * drift about which folders exist. Only the answer differs — a 404 rather than
 * a 422, for the reason `NOT_FOUND` gives. `_schemas/` parses here and lists as
 * empty: what hides it is `DeliveryQueryService`, not the grammar.
 */
function parsePrefix(raw: string | undefined): string {
  const prefix = raw ?? ''
  if (isFolderPrefix(prefix)) return prefix
  throw new NotFoundException(NOT_FOUND)
}

/**
 * `?at=` as an instant, or `null` for "now".
 *
 * A time with no offset is read as UTC rather than as the server's local time:
 * the same request must answer the same thing whichever machine serves it.
 */
function parseAt(raw: string | undefined, message: string): Date | null {
  if (raw === undefined || raw === '') return null
  const invalid = new FieldValidationException(
    { at: 'Use an ISO 8601 instant, such as 2026-01-31T12:00:00Z.' },
    message,
  )
  if (!ISO_8601.test(raw)) throw invalid

  const hasTime = raw.includes('T')
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/.test(raw)
  const at = new Date(hasTime && !hasZone ? `${raw}Z` : raw)
  if (Number.isNaN(at.getTime())) throw invalid
  return at
}

/**
 * `?tags=a,b` as a filter every item must match.
 *
 * Sorted and deduplicated because the list is a set, and because it goes into
 * a cache key — `tags=a,b` and `tags=b,a` are one question and must not be
 * cached as two. An empty entry is dropped rather than refused: `tags=a,` is a
 * trailing comma, not a request for a tag with no name.
 *
 * Everything else is refused rather than dropped, and that is the whole point.
 * The filter is `$all`, so a tag this function quietly discarded would *widen*
 * the result: a caller asking for twenty tags would get a 200 listing items
 * that match only sixteen of them, with nothing in the response to say the
 * question had been changed. A filter that cannot be answered as asked has to
 * say so — the same answer, on the same field, as writing a bad tag gets.
 */
function parseTags(raw: string | undefined, message: string): string[] {
  if (raw === undefined || raw === '') return []

  const tags = raw
    .split(',')
    .map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag !== '')

  for (const tag of tags) {
    if (tag.length > MAX_TAG_LENGTH) {
      throw new FieldValidationException(
        { tags: `Use at most ${MAX_TAG_LENGTH} characters per tag.` },
        message,
      )
    }
    if (!TAG_PATTERN.test(tag)) throw new FieldValidationException({ tags: BAD_TAG }, message)
  }

  // Counted after deduplication: `tags=a,a` is one tag named twice, which is a
  // slip with an obvious intent and does not change what was asked for.
  const distinct = [...new Set(tags)].sort()
  if (distinct.length > MAX_TAGS) {
    throw new FieldValidationException({ tags: `Filter by at most ${MAX_TAGS} tags.` }, message)
  }
  return distinct
}
