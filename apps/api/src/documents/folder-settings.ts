import { z } from 'zod'
import { isValidSchemaName } from '../schemas/schema-key'

/** The document types a folder may hand to a new document as its default. */
export const DOCUMENT_TYPES = ['json', 'md', 'text'] as const

/** Who may write into a folder: the CLI, the dashboard, or either. */
export const SYNC_SOURCES = ['cli', 'dashboard', 'any'] as const

/**
 * What a folder's `_index` document may say about the folder.
 *
 * Every field is optional, and an absent one means *inherit* — the value comes
 * from the nearest ancestor that does define it, or from the defaults in
 * `FoldersService`. There is no "unset" marker: to stop inheriting a parent's
 * value you state your own.
 */
export type FolderSettings = {
  title?: string
  description?: string
  order?: number
  defaultType?: (typeof DOCUMENT_TYPES)[number]
  searchable?: boolean
  syncSource?: (typeof SYNC_SOURCES)[number]
  /** The schema every json document in the folder is bound to unless it says otherwise. */
  defaultSchema?: string
}

/**
 * The recognised fields, parsed loosely on purpose.
 *
 * An `_index` is a document like any other: anyone with write access can put
 * whatever they like in it, and half of it will be things this API has never
 * heard of — a heading for the dashboard, a note to the next editor. So unknown
 * keys are stripped rather than rejected, and each known key is validated on
 * its own.
 */
const strictSettings = z.object({
  title: z.string(),
  description: z.string(),
  order: z.number(),
  defaultType: z.enum(DOCUMENT_TYPES),
  searchable: z.boolean(),
  syncSource: z.enum(SYNC_SOURCES),
  // A name, not a reference: the schema it points at may not exist yet — an
  // `_index` and the schema it names arrive in the same push often enough —
  // and a name that could never be a schema key at all, for its grammar or its
  // length, is dropped like any other unusable setting.
  defaultSchema: z.string().refine(isValidSchemaName),
})

export const folderSettingsSchema = strictSettings.partial()

/**
 * Reads whatever an `_index` version happens to hold as folder settings.
 *
 * Never throws and never rejects the whole object: a field with the wrong type
 * is treated as absent, exactly as if it had not been written. Folder metadata
 * is data, not a request — a typo in one field of an `_index` must not take out
 * the folder's other settings, and must certainly not fail the read of every
 * document underneath it.
 */
export function parseFolderSettings(content: unknown): FolderSettings {
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return {}

  const settings: FolderSettings = {}
  for (const [field, fieldSchema] of Object.entries(strictSettings.shape)) {
    const value = (content as Record<string, unknown>)[field]
    if (value === undefined) continue
    const parsed = fieldSchema.safeParse(value)
    // A wrong-typed field is dropped rather than defaulted, so the nearest
    // *valid* ancestor still wins for it.
    if (parsed.success) Object.assign(settings, { [field]: parsed.data })
  }
  return settings
}
