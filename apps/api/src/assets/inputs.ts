import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { MAX_ALT_LENGTH, MAX_NAME_LENGTH } from './asset-name'
import { ASSET_VISIBILITIES, type AssetVisibility } from './visibility'

export const COULD_NOT_LIST = 'Could not list the files.'
export const COULD_NOT_UPLOAD = 'Could not upload the file.'
export const COULD_NOT_SAVE = 'Could not save the file.'
export const NO_SUCH_ASSET = 'No such asset.'

export const MAX_LIST = 100
export const DEFAULT_LIST = 50
export const MAX_MIME_FILTERS = 20
export const MAX_QUERY = 100
export const MIME_FILTER_PATTERN = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/
export const BAD_MIME_FILTER = 'Use a type like image/png, or a family like image/*.'
export const BAD_CURSOR = 'Use the cursor from the previous page, or leave it out to start again.'
/** What a `visibility` that is neither is told, on the upload and on the patch alike. */
export const BAD_VISIBILITY = 'Choose public or private.'

/** A repeated query parameter arrives as an array; a single one as a string. */
const repeatable = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : [v]))

export const listAssetsQuerySchema = z.object({
  q: z
    .string()
    .max(MAX_QUERY, `Use at most ${MAX_QUERY} characters.`)
    .optional()
    .meta({ description: 'A case-insensitive substring of the name.' }),
  mime: repeatable
    .optional()
    .refine(
      (list) => !list || list.length <= MAX_MIME_FILTERS,
      `Filter by at most ${MAX_MIME_FILTERS} types.`,
    )
    .refine((list) => !list || list.every((m) => MIME_FILTER_PATTERN.test(m)), BAD_MIME_FILTER)
    .meta({
      description: 'A full type (`image/png`) or a family (`image/*`); repeat it to OR several.',
    }),
  limit: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? DEFAULT_LIST : Number(v)))
    .refine(
      (v) => Number.isInteger(v) && v >= 1 && v <= MAX_LIST,
      `Ask for between 1 and ${MAX_LIST} assets.`,
    )
    .meta({ description: `1 to ${MAX_LIST}, ${DEFAULT_LIST} by default.` }),
  cursor: z
    .string()
    .optional()
    .meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
  visibility: z
    .enum(ASSET_VISIBILITIES, BAD_VISIBILITY)
    .optional()
    .meta({ description: '`public` or `private`. Absent returns both.' }),
  folder: z
    .string()
    .optional()
    .meta({ description: 'A folder id, or `root`. Absent returns every file in the project.' }),
})

export type ListAssetsQuery = {
  q: string | null
  mime: string[]
  limit: number
  cursor: AssetCursor | null
  visibility: AssetVisibility | null
  folder: string | null
}
export type AssetCursor = { createdAt: Date; id: string }

export function parseListAssetsQuery(raw: unknown): ListAssetsQuery {
  const parsed = listAssetsQuerySchema.safeParse(raw)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST)
  return {
    q: parsed.data.q || null,
    mime: parsed.data.mime ?? [],
    limit: parsed.data.limit,
    cursor: decodeAssetCursor(parsed.data.cursor),
    visibility: parsed.data.visibility ?? null,
    folder: parsed.data.folder ?? null,
  }
}

/** `[createdAt ms, id]`, base64url — keyset on `(createdAt desc, _id desc)`. */
export function encodeAssetCursor(cursor: AssetCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt.getTime(), cursor.id])).toString('base64url')
}

export function decodeAssetCursor(raw: string | undefined): AssetCursor | null {
  if (raw === undefined || raw === '') return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      Number.isInteger(parsed[0]) &&
      typeof parsed[1] === 'string'
    ) {
      return { createdAt: new Date(parsed[0] as number), id: parsed[1] }
    }
  } catch {
    // Falls through: a cursor is ours or it is nothing.
  }
  throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_LIST)
}

export const patchAssetSchema = z.strictObject({
  name: z
    .string('Enter a name.')
    .max(MAX_NAME_LENGTH, `Use at most ${MAX_NAME_LENGTH} characters.`)
    .optional(),
  alt: z
    .string()
    .max(MAX_ALT_LENGTH, `Use at most ${MAX_ALT_LENGTH} characters.`)
    .nullable()
    .optional(),
  visibility: z.enum(ASSET_VISIBILITIES, BAD_VISIBILITY).optional(),
  folderId: z.string().nullable().optional(),
})
export type PatchAssetInput = z.infer<typeof patchAssetSchema>

/** A regular expression that matches `text` literally, for the name search. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
