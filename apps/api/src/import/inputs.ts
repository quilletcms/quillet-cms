import { z } from 'zod'
import { ASSET_VISIBILITIES } from '../assets/visibility'
import { DOCUMENT_TYPES } from '../documents/folder-settings'

/** The heading on every refusal the stage route raises. */
export const COULD_NOT_STAGE = 'Could not stage the import.'

/** The heading on every refusal the commit route raises. */
export const COULD_NOT_COMMIT = 'Could not commit the import.'

/** The heading on every refusal the bytes route raises. */
export const COULD_NOT_RECEIVE = 'Could not store these bytes.'

/** The only archive format this route reads. */
export const ARCHIVE_FORMAT = 1

/** What a 404 on any of these routes says, whatever the reason. */
export const NO_SUCH_IMPORT = 'No such import.'

/** What a bytes request naming an id the archive does not hold is told. */
export const NO_SUCH_ARCHIVED_ASSET = 'This import does not carry that asset.'

/**
 * An instant as the archive wrote it.
 *
 * Every date in an archive came out of `Date.toJSON()`, so it is an ISO
 * instant; `offset: true` accepts one written with a numeric offset as well,
 * because an archive is a file people edit and `+00:00` is the same instant.
 * Converted to a `Date` in the service rather than here, so the request schema
 * — which is what the contract publishes — describes the string on the wire.
 */
const archivedDate = z.iso.datetime({ offset: true })

/**
 * One archived version: the view the versions route answered, with its body.
 *
 * Non-strict on purpose, here and in every schema below. The archive holds the
 * *views* this API answered with, and a view gains fields — a version that
 * grew a field after the backup was written must still restore, and one
 * written by a later release must not be refused for carrying a field this one
 * has not heard of. What the import needs is named; the rest is dropped.
 */
export const archivedVersionSchema = z.object({
  number: z.number().int().min(1),
  contentHash: z.string(),
  message: z.string().nullable().default(null),
  createdBy: z.string().min(1),
  createdAt: archivedDate,
  publishedAt: archivedDate.nullable().default(null),
  unpublishedAt: archivedDate.nullable().default(null),
  /**
   * The body, under the name the archive gives it.
   *
   * `body` rather than `content` because that is what format 1 writes (CLI
   * design §8.1): the versions route answers `content` only under `bodies=1`,
   * and the archive renames it as it writes the file. `content` is accepted as
   * a fallback so that an archive assembled straight from the API's own
   * answers — which is what a fixture builder produces — is not refused for
   * the one field it did not rename.
   */
  body: z.unknown().optional(),
  content: z.unknown().optional(),
})

export type ArchivedVersion = z.infer<typeof archivedVersionSchema>

/** The body of an archived version, whichever of the two names it arrived under. */
export function bodyOf(version: ArchivedVersion): unknown {
  return version.body !== undefined ? version.body : version.content
}

/** One archived document: the `DocumentView`, what was live, and the history. */
export const archivedDocumentSchema = z.object({
  document: z.object({
    key: z.string(),
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    title: z.string().nullable().default(null),
    order: z.number().default(0),
    tags: z.array(z.string()).default([]),
    /**
     * The document's *own* `searchable`, which is nullable: `null` inherits the
     * folder's. `DocumentView.searchable` is the resolved boolean and
     * `searchableSource` says where it came from, so an archive carrying the
     * resolved value alone would turn every inherited `searchable` into a
     * decision about the document. The pair is read in the service.
     */
    searchable: z.boolean().nullable().default(null),
    searchableSource: z.enum(['document', 'folder']).optional(),
    /** The row's own binding; `null` inherits the key's or the folder's. */
    schema: z.string().nullable().default(null),
    createdBy: z.string().min(1),
    createdAt: archivedDate,
    updatedAt: archivedDate,
  }),
  /** The version number delivery served, or `null`. */
  published: z.number().int().min(1).nullable().default(null),
  /** Newest first, as the archive writes them. */
  versions: z.array(archivedVersionSchema).min(1),
})

export type ArchivedDocument = z.infer<typeof archivedDocumentSchema>

/** One row of `assets/index.json`: `AssetView` with `url` removed. */
export const archivedAssetSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  /** Not in format 1; read where a later archive carries it. */
  filename: z.string().nullable().optional(),
  mime: z.string().min(1),
  size: z.number().int().nonnegative(),
  sha256: z.string(),
  width: z.number().int().nullable().default(null),
  height: z.number().int().nullable().default(null),
  animated: z.boolean().default(false),
  alt: z.string().nullable().default(null),
  visibility: z.enum(ASSET_VISIBILITIES),
  folderId: z.string().nullable().default(null),
  createdBy: z.string().min(1),
  createdAt: archivedDate,
  /** When the name, alt, visibility or folder last moved. */
  updatedAt: archivedDate.optional(),
})

export type ArchivedAsset = z.infer<typeof archivedAssetSchema>

/** One row of `folders.json`: a media folder, by id and parent id. */
export const archivedFolderSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  parentId: z.string().nullable().default(null),
})

export type ArchivedFolder = z.infer<typeof archivedFolderSchema>

/**
 * The whole staging body: the archive minus its asset bytes.
 *
 * `environments` is the archive's `environments.json` and is recorded rather
 * than acted on — the import never creates an environment, and which ones it
 * writes into is decided by the keys of `documents`. Keeping it means a stuck
 * import can be read beside the archive it came from.
 */
export const stageImportSchema = z.object({
  manifest: z.object({
    format: z.number().int(),
    cli: z.string().optional(),
    project: z.string().optional(),
    createdAt: archivedDate.optional(),
  }),
  environments: z.array(z.object({ key: z.string() })).default([]),
  folders: z.array(archivedFolderSchema).default([]),
  assets: z.array(archivedAssetSchema).default([]),
  /** One entry per target environment, keyed by the environment's key. */
  documents: z.record(z.string(), z.array(archivedDocumentSchema)),
})

export type StageImportInput = z.infer<typeof stageImportSchema>

/** What a commit may narrow itself to. Absent commits every staged environment. */
export const commitImportSchema = z.object({
  environments: z.array(z.string()).optional(),
})

export type CommitImportInput = z.infer<typeof commitImportSchema>

/** The sentence a version whose recomputed hash disagrees with the archive gets. */
export const hashMismatch = (number: number): string =>
  `Version ${number} does not hash to its recorded contentHash.`

/** The sentence a published pointer at a version the archive does not carry gets. */
export const NO_SUCH_PUBLISHED_VERSION =
  'The published version is not one of this document’s versions.'

/** The sentence a version history with a gap or a repeat in it gets. */
export const BAD_VERSION_NUMBERS =
  'Version numbers must run consecutively upwards, oldest first, from at least 1.'

/** The sentence a body pointing at an asset nothing can resolve gets. */
export const danglingAsset = (id: string): string =>
  `No asset "${id}" in the archive or in this project.`

/** The sentence a body pointing at a key the same environment does not hold gets. */
export const danglingRef = (key: string): string =>
  `No document at "${key}" in this environment’s archive.`

/** The sentence a folder whose `parentId` names nothing in `folders.json` gets. */
export const danglingFolder = (parentId: string): string =>
  `No folder "${parentId}" in this archive’s folders.`

/** The sentence a folder that is its own ancestor gets. */
export const FOLDER_CYCLE = 'This folder is inside itself; the archive’s folder tree has a loop.'

/** The sentence a folder nested past `MAX_FOLDER_DEPTH` gets. */
export const folderTooDeep = (max: number): string =>
  `Folders nest at most ${max} deep; this one is deeper.`

/** The sentence a folder id that appears twice in `folders.json` gets. */
export const DUPLICATE_FOLDER = 'This folder id appears twice in the archive.'
