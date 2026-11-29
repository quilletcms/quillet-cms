import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { mongo, Types, type Model } from 'mongoose'
import { createReadStream } from 'node:fs'
import { actorRef, type Actor } from '../auth/actor'
import { isAssetId } from '../assets/asset-id'
import { collectAssetReferences } from '../assets/asset-references'
import {
  folderNameProblem,
  MAX_FOLDER_DEPTH,
  normaliseFolderName,
} from '../assets/folders/folder-name'
import { Asset, type AssetDocument } from '../assets/schemas/asset.schema'
import { sniffMime } from '../assets/sniff'
import { scanSvg, UNSAFE_SVG } from '../assets/svg-scanner'
import {
  ASSET_STORE,
  assetPrefix,
  importKey,
  importPrefix,
  type AssetStore,
} from '../assets/store/asset-store'
import { FieldValidationException, type FieldErrors } from '../common/errors/field-error'
import { QuotaExceededException } from '../common/errors/quota-exceeded'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { WriteConflictException } from '../common/errors/write-conflict'
import { ConfigService } from '../config/config.module'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { contentHash } from '../documents/content-hash'
import { KEY_BOUND_TO_OTHER_ENV } from '../documents/environment-param'
import { InvalidKeyError, parseKey } from '../documents/key.util'
import { isLakeKey, lakeNameOf } from '../documents/lake-key'
import {
  BAD_LAKE_KEY,
  LAKE_DEFAULT_LOCALE_ONLY,
  LAKE_HAS_NO_SCHEMA,
  LAKE_IS_JSON,
  lakeShapeErrors,
} from '../documents/lake-rules'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { EnvironmentsService } from '../environments/environments.service'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { collectReferences, RESERVED_REFERENCE } from '../schemas/references'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { MAX_FIELDS } from '../schemas/validate'
import {
  AssetConflictException,
  AssetsMissingException,
  EnvironmentNotEmptyException,
  type AssetConflict,
  type NotEmptyEnvironment,
} from './errors'
import {
  ARCHIVE_FORMAT,
  BAD_VERSION_NUMBERS,
  bodyOf,
  COULD_NOT_RECEIVE,
  COULD_NOT_STAGE,
  danglingAsset,
  danglingFolder,
  danglingRef,
  DUPLICATE_FOLDER,
  FOLDER_CYCLE,
  folderTooDeep,
  hashMismatch,
  NO_SUCH_ARCHIVED_ASSET,
  NO_SUCH_IMPORT,
  NO_SUCH_PUBLISHED_VERSION,
  type ArchivedAsset,
  type ArchivedDocument,
  type ArchivedFolder,
  type ArchivedVersion,
  type StageImportInput,
} from './inputs'
import {
  ImportDocument,
  type ImportDocumentDocument,
  type StagedDocument,
} from './schemas/import-document.schema'
import type { RawBody } from './raw-body'
import {
  IMPORT_COMMIT_GRACE_MS,
  IMPORT_TTL_MS,
  ProjectImport,
  type ImportAsset,
  type ProjectImportDocument,
} from './schemas/import.schema'

/**
 * Who is asking, for which project.
 *
 * Project-level like `AssetContext` and for the same reason: an import writes
 * into several environments at once, so there is no `:env` in the path to
 * resolve one from. Which environments this actor may write into is decided in
 * `stage`, against the key's binding.
 */
export type ImportContext = { project: ProjectDocument; actor: Actor }

/** What `POST /import` answers. */
export type ImportStagedView = {
  id: string
  expiresAt: Date
  assets: { needed: string[]; reused: string[] }
  environments: string[]
}

/** What `GET /import/{importId}` and a bytes upload answer. */
export type ImportStateView = {
  id: string
  state: string
  expiresAt: Date
  environments: string[]
  committed: string[]
  assets: { needed: string[]; reused: string[]; received: string[]; missing: string[] }
}

/** The sentence a `documents` key that names nothing gets. */
const NO_SUCH_ENVIRONMENT = 'No such environment in this project.'

/**
 * What a version too large for one database row is told. No CMS could have
 * written it — each version is a row of its own there — so only an archive
 * edited by hand reaches this.
 */
export const VERSION_TOO_LARGE =
  'This version is larger than one database row can hold, so it cannot be restored.'

/** What an abort of an import that is mid-commit is told. */
export const BUSY_COMMITTING =
  'This import is being committed; wait for it to finish before aborting it.'

/** What an abort is told while a sibling import of the same project is being committed. */
export const BUSY_PROJECT =
  'Another import of this project is being committed; retry once it has finished, or ' +
  'abort that import if it has died.'

/** The sentence an archive written by a format this route cannot read gets. */
const badFormat = (format: unknown): string =>
  `This route reads archive format ${ARCHIVE_FORMAT}; this one says ${JSON.stringify(format)}.`

/** The sentence a locale the project does not have gets. */
const missingLocales = (locales: string[]): string =>
  `Add ${locales.map((locale) => `\`${locale}\``).join(', ')} to the project’s locales first.`

/** What bytes nothing recognises are told, worded as an upload words it. */
const NOT_RECOGNISED = 'This file type is not recognised.'

/** The whole of a spooled file as text, for the SVG scan. */
async function readWholeText(path: string): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path)) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** How often the sweeper looks for imports that have run out of time. */
export const SWEEP_INTERVAL_MS = 5 * 60_000

/**
 * The server half of backup and restore: an archive, staged and then written
 * back into a project as it was.
 *
 * Three steps rather than one request, because assets can be gigabytes: the
 * metadata is validated and stored first, the bytes arrive one at a time and
 * are verified against the hashes that metadata carries, and the commit is a
 * transaction per environment that needs nothing from the network. Each step is
 * idempotent enough to retry, which is what makes a restore over a flaky link a
 * thing somebody can finish.
 *
 * Staging is where every refusal lives. By the time a commit runs, every key is
 * legal, every locale exists, every version hashes to what it says, every
 * pointer resolves and every byte is in the store — so the transaction has
 * nothing left to discover and the only thing that can stop it is the database.
 */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name)

  constructor(
    @InjectModel(ProjectImport.name) private readonly imports: Model<ProjectImportDocument>,
    @InjectModel(ImportDocument.name)
    private readonly staged: Model<ImportDocumentDocument>,
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    private readonly environments: EnvironmentsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * The archive minus its bytes, checked from end to end and written down.
   *
   * Every check before any row, and all the field failures together: an archive
   * is a file somebody has on disk, and hearing about its mistakes one request
   * at a time is the slowest possible way to find out that a backup cannot be
   * restored. The order is the order of how much it costs to be sure — the
   * format, then the environments, then the keys and locales, then the version
   * histories, then every data lake against the rules a write holds it to, in
   * every version, then the assets, then the pointers, which are the only
   * checks that need the archive read twice.
   */
  async stage(ctx: ImportContext, input: StageImportInput): Promise<ImportStagedView> {
    const fields: FieldErrors = {}
    if (input.manifest.format !== ARCHIVE_FORMAT) {
      throw new FieldValidationException(
        { 'manifest.format': badFormat(input.manifest.format) },
        COULD_NOT_STAGE,
      )
    }

    const envKeys = Object.keys(input.documents)
    if (envKeys.length === 0) {
      throw new FieldValidationException(
        { documents: 'Name at least one environment to import into.' },
        COULD_NOT_STAGE,
      )
    }

    const resolved = await this.resolveEnvironments(ctx, envKeys, fields)
    this.checkDocuments(ctx, input, fields)
    this.checkLakes(ctx, input, fields)
    this.checkAssetIds(input.assets, fields)
    this.checkFolders(input.folders, fields)
    const rows = this.stagingRows(input, fields)
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_STAGE)

    await this.assertEmpty(ctx, resolved)
    const assets = await this.classifyAssets(ctx, input.assets)
    await this.assertQuota(ctx, assets)
    this.checkPointers(input, assets, await this.projectAssetIds(ctx), fields)
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_STAGE)

    const now = new Date()
    const expiresAt = new Date(now.getTime() + IMPORT_TTL_MS)
    const [record] = await this.imports.create([
      {
        projectId: ctx.project._id,
        actor: actorRef(ctx.actor),
        manifest: input.manifest,
        folders: input.folders,
        assets,
        environments: [...resolved].map(([key, environment]) => ({
          key,
          envId: environment._id,
        })),
        state: 'staging',
        committed: [],
        createdAt: now,
        expiresAt,
      },
    ])

    // After the import row, so a crash between the two leaves rows the sweeper
    // can find rather than orphans nothing points at. `insertMany` per
    // environment rather than one call for the whole archive: a project with
    // forty thousand documents is forty thousand rows, and one insert of that
    // size is a request no server should be asked to hold in memory.
    for (const env of envKeys) {
      const staged = rows.get(env) ?? []
      for (let at = 0; at < staged.length; at += INSERT_BATCH) {
        await this.staged.insertMany(
          staged
            .slice(at, at + INSERT_BATCH)
            .map((row) => ({ importId: record._id, ...row, expiresAt })),
        )
      }
    }

    return {
      id: record._id.toString(),
      expiresAt,
      assets: {
        needed: assets.filter((asset) => !asset.reused).map((asset) => asset.id),
        reused: assets.filter((asset) => asset.reused).map((asset) => asset.id),
      },
      environments: envKeys,
    }
  }

  /**
   * Every archived document as the staging rows it is written as, per
   * environment, and a field error for each version no row could hold.
   *
   * A history goes into one row while it fits under `STAGED_ROW_BYTES` and
   * continues in the next `part` when it does not, so no row passes Mongo's
   * 16 MB however many times a document was saved. What that relies on is a
   * single version fitting in a row beside its document, and one written by a
   * CMS always does: there every version is a row of its own, under the same
   * limit, and its archived form holds less than that row. A version that does
   * not fit was made by hand, and is refused here, before anything is written.
   *
   * Sized with the driver's own `calculateObjectSize`, against the row as it
   * will be inserted: the import's id and expiry are fixed-size values, so a
   * stand-in for each weighs exactly what the real one will.
   */
  private stagingRows(
    input: StageImportInput,
    fields: FieldErrors,
  ): Map<string, Omit<ImportDocument, 'importId' | 'expiresAt'>[]> {
    const rows = new Map<string, Omit<ImportDocument, 'importId' | 'expiresAt'>[]>()
    for (const [env, archived] of Object.entries(input.documents)) {
      const staged: Omit<ImportDocument, 'importId' | 'expiresAt'>[] = []
      for (const entry of archived) {
        const envelope = {
          env,
          key: entry.document.key,
          locale: entry.document.locale,
          document: entry.document,
          published: entry.published,
        }
        const empty = mongo.BSON.calculateObjectSize({
          importId: new Types.ObjectId(),
          ...envelope,
          part: 0,
          versions: [],
          expiresAt: new Date(0),
        })
        let versions: ArchivedVersion[] = []
        let size = empty
        // Counted within the document: its first row is part 0 wherever the
        // document sits in the archive.
        let part = 0
        // Reversed once, here, so every later reader gets history in the order
        // it has to be written in and nobody has to remember which way round
        // the archive stores it.
        for (const version of [...entry.versions].reverse()) {
          const body = mongo.BSON.calculateObjectSize(version)
          // An array element is a type byte, its index as a C string, and the value.
          const element = (index: number): number => 2 + String(index).length + body
          if (versions.length > 0 && size + element(versions.length) > STAGED_ROW_BYTES) {
            staged.push({ ...envelope, part: part++, versions })
            versions = []
            size = empty
          }
          if (size + element(versions.length) > STAGED_ROW_BYTES) {
            const at = `documents.${env}.${entry.document.key}.${entry.document.locale}`
            fields[`${at}.versions.${version.number}`] ??= VERSION_TOO_LARGE
            continue
          }
          size += element(versions.length)
          versions.push(version)
        }
        if (versions.length > 0) staged.push({ ...envelope, part, versions })
      }
      rows.set(env, staged)
    }
    return rows
  }

  /**
   * Every named environment as a row, with a field error for each that is not
   * one — and a 403 for a key reaching past its own.
   *
   * The 403 is raised here rather than accumulated, because it is not a
   * mistake in the archive: the archive is fine and the credential is wrong,
   * and reporting it beside "this key is not a locale" would suggest editing
   * the file.
   */
  private async resolveEnvironments(
    ctx: ImportContext,
    envKeys: string[],
    fields: FieldErrors,
  ): Promise<Map<string, { _id: Types.ObjectId }>> {
    const resolved = new Map<string, { _id: Types.ObjectId }>()
    for (const key of envKeys) {
      try {
        const environment = await this.environments.byKey(ctx.project._id.toString(), key)
        if (
          ctx.actor.kind === 'key' &&
          ctx.actor.envId !== null &&
          ctx.actor.envId !== environment._id.toString()
        ) {
          throw new ForbiddenException(KEY_BOUND_TO_OTHER_ENV)
        }
        resolved.set(key, environment)
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err
        fields[`documents.${key}`] = NO_SUCH_ENVIRONMENT
      }
    }
    return resolved
  }

  /** Refuses any target that still holds rows — deleted ones included (§5.1). */
  private async assertEmpty(
    ctx: ImportContext,
    resolved: Map<string, { _id: Types.ObjectId }>,
  ): Promise<void> {
    const occupied: NotEmptyEnvironment[] = []
    for (const [key, environment] of resolved) {
      // No `deletedAt: null`: a deleted row still owns its
      // `(projectId, envId, key, locale)`, so an archive carrying that key
      // would lose the race with an index rather than be refused by a rule.
      const documents = await this.documents
        .countDocuments({ projectId: ctx.project._id, envId: environment._id })
        .exec()
      if (documents > 0) occupied.push({ env: key, documents })
    }
    if (occupied.length > 0) throw new EnvironmentNotEmptyException(occupied)
  }

  /**
   * Keys, locales, duplicates, version histories and publish pointers.
   *
   * One pass over the whole archive, filing every failure under the document it
   * belongs to: `documents.<env>.<key>.<locale>`, with the version number
   * appended where the failure is a version's. Paths rather than request
   * indexes because an archive is addressed by name — a caller told
   * `documents.prod.17` would have to count files to find out which one.
   */
  private checkDocuments(ctx: ImportContext, input: StageImportInput, fields: FieldErrors): void {
    const locales = new Set(ctx.project.locales)
    const missing = new Set<string>()

    for (const [env, archived] of Object.entries(input.documents)) {
      const seen = new Set<string>()
      for (const entry of archived) {
        const { key, locale } = entry.document
        const at = `documents.${env}.${key}.${locale}`
        try {
          parseKey(key)
        } catch (err) {
          if (!(err instanceof InvalidKeyError)) throw err
          fields[`${at}.key`] ??= err.message
          continue
        }
        if (!locales.has(locale)) missing.add(locale)
        const identity = `${key}|${locale}`
        if (seen.has(identity)) {
          fields[`${at}.locale`] ??= 'This document appears twice in the archive.'
          continue
        }
        seen.add(identity)
        this.checkVersions(entry, at, fields)
      }
    }
    if (missing.size > 0) fields.locales ??= missingLocales([...missing].sort())
  }

  /**
   * Every data lake in the archive, held to the rules a write would hold it to
   * (design §5.2) — in every version, not only the head.
   *
   * A commit writes the whole history straight into the collection, past
   * `prepareWrite`, and a rollback or a version read hands any one of those
   * bodies back out; a lake that no save would have accepted has to be refused
   * here or it is restored for good. The same sentences as the write path, filed
   * under the document and, for a body, the version and the field. A folder's
   * own `_index` under `_lakes/` is settings, not a lake, and the ordinary rules
   * for an `_index` already apply to it. A key the grammar refuses was reported
   * by `checkDocuments` and is not looked at again.
   */
  private checkLakes(ctx: ImportContext, input: StageImportInput, fields: FieldErrors): void {
    for (const [env, archived] of Object.entries(input.documents)) {
      for (const entry of archived) {
        const { key, locale, type, schema } = entry.document
        if (!isLakeKey(key)) continue
        try {
          if (parseKey(key).isIndex) continue
        } catch (err) {
          if (!(err instanceof InvalidKeyError)) throw err
          continue
        }
        const at = `documents.${env}.${key}.${locale}`
        if (lakeNameOf(key) === null) fields[`${at}.key`] ??= BAD_LAKE_KEY
        if (type !== 'json') fields[`${at}.type`] ??= LAKE_IS_JSON
        if (locale !== ctx.project.defaultLocale)
          fields[`${at}.locale`] ??= LAKE_DEFAULT_LOCALE_ONLY
        if (schema !== null) fields[`${at}.schema`] ??= LAKE_HAS_NO_SCHEMA
        // At most `MAX_FIELDS` per lake, across its versions, newest first, as
        // `lakeShapeErrors` caps one body: twenty saves of a lake of 10,000
        // bad fields would otherwise be a refusal of megabytes.
        let named = 0
        for (const version of entry.versions) {
          const errors = lakeShapeErrors(bodyOf(version))
          if (errors === null) continue
          for (const [path, message] of Object.entries(errors)) {
            if (named >= MAX_FIELDS) break
            const field = `${at}.versions.${version.number}${path === '' ? '' : `.${path}`}`
            fields[field] ??= message
            named += 1
          }
        }
      }
    }
  }

  /**
   * One document's history: consecutive numbers, honest hashes, and a publish
   * pointer at a version that is there.
   *
   * The hash is recomputed with the CMS's own `contentHash` rather than
   * trusted, which is the whole point of the archive carrying it: a body that
   * was corrupted in transit or edited by hand restores with a hash that says
   * it was not, and every later comparison — a CLI diff, a delivery ETag —
   * would be answering about content nobody wrote.
   */
  private checkVersions(entry: ArchivedDocument, at: string, fields: FieldErrors): void {
    // The archive writes newest first; a history reads oldest first.
    const versions = [...entry.versions].reverse()
    let previous: number | null = null
    for (const version of versions) {
      if (previous !== null && version.number !== previous + 1) {
        fields[`${at}.versions`] ??= BAD_VERSION_NUMBERS
        break
      }
      previous = version.number
    }
    for (const version of versions) {
      if (contentHash(bodyOf(version)) !== version.contentHash) {
        fields[`${at}.versions.${version.number}.contentHash`] ??= hashMismatch(version.number)
      }
    }
    if (
      entry.published !== null &&
      !versions.some((version) => version.number === entry.published)
    ) {
      fields[`${at}.published`] ??= NO_SUCH_PUBLISHED_VERSION
    }
  }

  /**
   * `folders.json`: a real tree, with names this project would accept.
   *
   * Checked here because the commit walks it. `restoreFolders` resolves a
   * folder's parents before itself, so a folder that is its own ancestor is a
   * walk with no end — and the commit runs on a shared process, so an archive
   * with a loop in it is not one bad restore but a request that never returns.
   * The walk is bounded here instead, and `restoreFolders` is made cycle-safe
   * as well: this is the check, that is the seatbelt.
   *
   * The name rules are `AssetFoldersService`'s own, reached through the same
   * functions, because the commit creates through that service: a name it
   * would refuse has to fail here, where the answer is a field error naming the
   * folder, rather than half way through a transaction.
   */
  private checkFolders(folders: ArchivedFolder[], fields: FieldErrors): void {
    if (folders.length === 0) return
    const byId = new Map<string, ArchivedFolder>()
    for (const folder of folders) {
      if (byId.has(folder.id)) {
        fields[`folders.${folder.id}`] ??= DUPLICATE_FOLDER
        continue
      }
      byId.set(folder.id, folder)
    }

    for (const folder of folders) {
      const at = `folders.${folder.id}`
      const problem = normaliseFolderName(folder.name) === null
      if (problem) fields[`${at}.name`] ??= folderNameProblem(folder.name)

      // Each folder walked to the root on its own, with a visited set of its
      // own: a loop anywhere above a folder is a loop that folder is in, and
      // the depth is counted on the way so both answers come out of one walk.
      const seen = new Set<string>([folder.id])
      let at_ = folder
      let depth = 1
      for (;;) {
        if (at_.parentId === null) break
        const parent = byId.get(at_.parentId)
        if (!parent) {
          fields[`${at}.parentId`] ??= danglingFolder(at_.parentId)
          break
        }
        if (seen.has(parent.id)) {
          fields[`${at}.parentId`] ??= FOLDER_CYCLE
          break
        }
        seen.add(parent.id)
        depth += 1
        if (depth > MAX_FOLDER_DEPTH) {
          fields[`${at}.parentId`] ??= folderTooDeep(MAX_FOLDER_DEPTH)
          break
        }
        at_ = parent
      }
    }
  }

  /** Asset ids, against the one grammar every asset id in this system has. */
  private checkAssetIds(assets: ArchivedAsset[], fields: FieldErrors): void {
    const seen = new Set<string>()
    for (const asset of assets) {
      if (!isAssetId(asset.id)) {
        fields[`assets.${asset.id}`] ??= 'Not an asset id.'
        continue
      }
      if (seen.has(asset.id)) fields[`assets.${asset.id}`] ??= 'This asset appears twice.'
      seen.add(asset.id)
    }
  }

  /**
   * Which archived assets this project already holds, and which it cannot take.
   *
   * Three conflicts, one refusal. The same id with different bytes is the one
   * the design names: every pointer in the archive would resolve to a file that
   * is not the one it meant. The same bytes under a *different* id is the
   * second, and is refused here rather than discovered at commit — the dedup
   * index `(projectId, sha256)` is unique, so that insert fails inside the
   * transaction and a duplicate key half way through a restore is the worst
   * place to learn it.
   *
   * The third is the one the design did not have, and the round-trip test found
   * it: `Asset._id` is the collection's primary key, so an asset id is unique
   * across the **instance** rather than within a project. Restoring an archive
   * beside the project it was taken from — the same server, both projects still
   * there — asks for ids another project is holding, and every one of those
   * inserts would fail. It is refused at staging with the same code and its own
   * sentence, because the fix is not something the archive can express: the
   * source project has to go, or the restore has to happen somewhere else.
   */
  private async classifyAssets(
    ctx: ImportContext,
    archived: ArchivedAsset[],
  ): Promise<ImportAsset[]> {
    if (archived.length === 0) return []
    const ids = archived.map((asset) => asset.id)
    const hashes = archived.map((asset) => asset.sha256)
    // No `projectId` on the id half: the id is the primary key of the whole
    // collection, so "is this id free" is a question about the instance.
    const existing = await this.assets
      .find({
        $or: [{ _id: { $in: ids } }, { projectId: ctx.project._id, sha256: { $in: hashes } }],
      })
      .select({ _id: 1, projectId: 1, sha256: 1 })
      .lean<{ _id: string; projectId: Types.ObjectId; sha256: string }[]>()
      .exec()
    const own = existing.filter((row) => row.projectId.equals(ctx.project._id))
    const byId = new Map(existing.map((row) => [row._id, row]))
    const byHash = new Map(own.map((row) => [row.sha256, row._id]))

    const conflicts: AssetConflict[] = []
    const staged: ImportAsset[] = []
    for (const asset of archived) {
      const row = byId.get(asset.id)
      const elsewhere = row !== undefined && !row.projectId.equals(ctx.project._id)
      const held = row !== undefined && !elsewhere ? row.sha256 : undefined
      const holder = byHash.get(asset.sha256)
      if (elsewhere) {
        conflicts.push({
          id: asset.id,
          reason: 'Another project on this instance already holds that asset id.',
        })
        continue
      }
      if (held !== undefined && held !== asset.sha256) {
        conflicts.push({
          id: asset.id,
          reason: 'This project already holds a different file under that id.',
        })
        continue
      }
      if (held === undefined && holder !== undefined) {
        conflicts.push({
          id: asset.id,
          reason: `This project already holds these bytes as "${holder}".`,
        })
        continue
      }
      staged.push({
        id: asset.id,
        name: asset.name,
        // Format 1 carries no filename; `name` is what an upload sets both
        // from, so a file nobody renamed round-trips exactly.
        filename: asset.filename ?? asset.name,
        mime: asset.mime,
        size: asset.size,
        sha256: asset.sha256,
        width: asset.width,
        height: asset.height,
        animated: asset.animated,
        alt: asset.alt,
        visibility: asset.visibility,
        folderId: asset.folderId,
        createdBy: asset.createdBy,
        createdAt: new Date(asset.createdAt),
        updatedAt: asset.updatedAt === undefined ? null : new Date(asset.updatedAt),
        reused: held !== undefined,
        // A reused asset's bytes are already in the store under the key the row
        // names, so there is nothing to ask for and nothing to move at commit.
        received: held !== undefined,
        promoted: false,
      })
    }
    if (conflicts.length > 0) throw new AssetConflictException(conflicts)
    return staged
  }

  /**
   * The space the bytes still to arrive would take, against the project's
   * quota — before a byte of it is accepted.
   *
   * Checked once here rather than per upload, and deliberately not reserved:
   * the reservation an upload makes exists to settle a race between two
   * uploads, and an import that reserved would leave a project billed for an
   * archive somebody abandoned. A restore that runs a project over its quota
   * while it is uploading is the bounded cost of that, and the commit's own
   * increment is what the project is finally charged.
   */
  private async assertQuota(ctx: ImportContext, assets: ImportAsset[]): Promise<void> {
    const quota = this.config.get().assets.projectQuotaBytes
    if (quota <= 0) return
    const wanted = assets
      .filter((asset) => !asset.reused)
      .reduce((total, asset) => total + asset.size, 0)
    const used = ctx.project.assetBytes ?? 0
    if (used + wanted > quota) throw new QuotaExceededException(used, quota)
  }

  /**
   * Every `{ "$asset": … }` and `{ "$ref": … }` in every body, resolved.
   *
   * A restore must not be able to produce what `sync/bulk` would have refused:
   * a pointer at an asset nothing holds is a broken image on a live page, and a
   * reference at a key this environment does not have is a document that cannot
   * be published. Both are checked across the *whole* history rather than the
   * newest version alone — an older version is what a rollback serves, and a
   * rollback that resolved to nothing would be a restore that quietly lost the
   * thing it was for.
   *
   * A reference to a data lake is refused with the write path's own sentence:
   * a lake is not a copy a document may hold (design §5.2).
   *
   * Schema documents are skipped, exactly as a save skips them: a `$ref` in one
   * is JSON Schema's own composition keyword and names a component, and a
   * `$asset` in one is refused on save so no archive can carry one.
   */
  private checkPointers(
    input: StageImportInput,
    assets: ImportAsset[],
    held: ReadonlySet<string>,
    fields: FieldErrors,
  ): void {
    const known = new Set(assets.map((asset) => asset.id))
    for (const [env, archived] of Object.entries(input.documents)) {
      const keys = new Set(archived.map((entry) => entry.document.key))
      for (const entry of archived) {
        const { key, locale, type } = entry.document
        if (type !== 'json' || key.startsWith(SCHEMAS_PREFIX)) continue
        const at = `documents.${env}.${key}.${locale}`
        for (const version of entry.versions) {
          const body = bodyOf(version)
          for (const pointer of collectAssetReferences(body)) {
            if (known.has(pointer.id) || held.has(pointer.id)) continue
            fields[`${at}.versions.${version.number}.${pointer.path}`] ??= danglingAsset(pointer.id)
          }
          for (const reference of collectReferences(body)) {
            const field = `${at}.versions.${version.number}.${reference.path}`
            // Before the dangling check, because an archive that carries the
            // lake makes the reference resolve: the write path refuses it
            // outright (`refusedReference`), and a restore must not be the way
            // past that. A lake's own fields were held to the lake rules by
            // `checkLakes`.
            if (isLakeKey(reference.key) && !isLakeKey(key)) {
              fields[field] ??= RESERVED_REFERENCE
              continue
            }
            if (keys.has(reference.key)) continue
            fields[field] ??= danglingRef(reference.key)
          }
        }
      }
    }
  }

  /**
   * Every asset id this project already holds.
   *
   * Read in full rather than asked about per pointer: a body may point at a
   * file the archive does not carry — an asset uploaded into the target project
   * before the restore — and a query per pointer would be one round trip per
   * image in the whole history.
   */
  private async projectAssetIds(ctx: ImportContext): Promise<ReadonlySet<string>> {
    const rows = await this.assets
      .find({ projectId: ctx.project._id })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec()
    return new Set(rows.map((row) => row._id))
  }

  /**
   * One archived asset's bytes: verified, sniffed, and stored under the key the
   * row will carry.
   *
   * Under a key of this **import's** own, not the final one. Two imports may be
   * staged at once naming the same asset id — the same backup restored twice, or
   * a crafted archive — and only committed rows are checked at staging, so
   * writing straight to the final key let the second overwrite what the first
   * had just made live. The commit moves each object once, server-side on S3
   * and a rename on disk, and an abort removes the import's prefix and never
   * anything a row names.
   *
   * The hash is the contract. The archive says what these bytes are and this
   * recomputes it, so a file truncated in transit is refused here rather than
   * restored as a broken image nobody notices for a month. The type is sniffed
   * exactly as an upload's is and held to the allow-list *and* to the archive's
   * own `mime`: bytes that sniff as something else are not the file the archive
   * described, whatever else they are.
   *
   * What is deliberately *not* redone is the image pass. `width`, `height` and
   * `animated` are taken from the archive, and the bytes are stored as they
   * arrive: they were probed and stripped when they were first uploaded, and an
   * import puts back what was there rather than re-deriving it — a second strip
   * pass would change the bytes, and with them the sha256 the archive is
   * verified against.
   */
  async receive(
    ctx: ImportContext,
    id: string,
    assetId: string,
    file: RawBody,
  ): Promise<ImportStateView> {
    const record = await this.rowOf(ctx, id)
    const asset = record.assets.find((one) => one.id === assetId)
    if (!asset) throw new NotFoundException(NO_SUCH_ARCHIVED_ASSET)
    // A reused asset's bytes belong to a row that already exists; re-sending
    // them would overwrite a file this import does not own.
    if (asset.reused || asset.received) return this.stateOf(record)

    if (file.sha256 !== asset.sha256) {
      throw new FieldValidationException(
        { file: `These bytes hash to ${file.sha256}; the archive says ${asset.sha256}.` },
        COULD_NOT_RECEIVE,
      )
    }
    // The length as well as the hash: the quota was checked and the row will be
    // written from what the archive declared, and a declared 0 over a real
    // megabyte is storage the project is never charged for.
    if (file.size !== asset.size) {
      throw new FieldValidationException(
        { file: `These bytes are ${file.size} bytes long; the archive says ${asset.size}.` },
        COULD_NOT_RECEIVE,
      )
    }
    const mime = await sniffMime(file.path)
    if (mime === null) {
      throw new FieldValidationException({ file: NOT_RECOGNISED }, COULD_NOT_RECEIVE)
    }
    const { assets: settings } = this.config.get()
    if (!settings.mimeAllowlist.includes(mime)) {
      throw new FieldValidationException(
        { file: `Files of type "${mime}" are not allowed.` },
        COULD_NOT_RECEIVE,
      )
    }
    if (mime !== asset.mime) {
      throw new FieldValidationException(
        { file: `These bytes are ${mime}; the archive says ${asset.mime}.` },
        COULD_NOT_RECEIVE,
      )
    }
    if (mime === 'image/svg+xml' && scanSvg(await readWholeText(file.path)) !== null) {
      throw new FieldValidationException({ file: UNSAFE_SVG }, COULD_NOT_RECEIVE)
    }

    const key = importKey(record.projectId.toString(), record._id.toString(), asset.id)
    try {
      await this.store.put(key, { path: file.path, size: file.size, mime })
    } catch (err) {
      this.logger.error(
        `Asset store failed on ${key}: ${err instanceof Error ? err.message : String(err)}`,
      )
      throw new StorageUnavailableException()
    }
    // After the bytes, so a crash between the two leaves an import that asks
    // for them again rather than a commit that writes a row over nothing.
    await this.imports
      .updateOne(
        { _id: record._id, 'assets.id': asset.id },
        { $set: { 'assets.$.received': true } },
      )
      .exec()
    return this.stateOf(await this.rowOf(ctx, id))
  }

  /**
   * One import of this project, or the 404 that says nothing about others.
   *
   * The binding `stage` checked, checked again on every later step: an import a
   * session staged for `prod` is not one a key bound to `staging` may feed,
   * commit or abort, and the import id alone must not be the credential.
   */
  async rowOf(ctx: ImportContext, id: string): Promise<ProjectImportDocument> {
    const found = Types.ObjectId.isValid(id)
      ? await this.imports.findOne({ _id: id, projectId: ctx.project._id }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_IMPORT)
    const bound = ctx.actor.kind === 'key' ? ctx.actor.envId : null
    if (
      bound !== null &&
      found.environments.some((environment) => environment.envId.toString() !== bound)
    ) {
      throw new ForbiddenException(KEY_BOUND_TO_OTHER_ENV)
    }
    return found
  }

  /** What is received, what is missing, and how far the commit has got. */
  stateOf(record: ProjectImportDocument): ImportStateView {
    const needed = record.assets.filter((asset) => !asset.reused)
    return {
      id: record._id.toString(),
      state: record.state,
      expiresAt: record.expiresAt,
      environments: record.environments.map((environment) => environment.key),
      committed: [...record.committed],
      assets: {
        needed: needed.map((asset) => asset.id),
        reused: record.assets.filter((asset) => asset.reused).map((asset) => asset.id),
        received: needed.filter((asset) => asset.received).map((asset) => asset.id),
        missing: needed.filter((asset) => !asset.received).map((asset) => asset.id),
      },
    }
  }

  async state(ctx: ImportContext, id: string): Promise<ImportStateView> {
    return this.stateOf(await this.rowOf(ctx, id))
  }

  /** The ids a commit is still waiting for, or `[]`. */
  missingAssets(record: ProjectImportDocument): string[] {
    return record.assets
      .filter((asset) => !asset.reused && !asset.received)
      .map((asset) => asset.id)
  }

  /** Refuses a commit while any needed byte is still on the client's disk. */
  assertReceived(record: ProjectImportDocument): void {
    const missing = this.missingAssets(record)
    if (missing.length > 0) throw new AssetsMissingException(missing)
  }

  /**
   * Abort: the staged rows and every byte this import put in the store.
   *
   * A reused asset's bytes are never touched — they belong to a row that
   * already exists and that this import never wrote. Everything else waits
   * under this import's own prefix, which goes whole; a final key goes only
   * where this import promoted it and no row names it. Doing it before the row
   * goes means a failure here leaves an import somebody can abort again rather
   * than bytes nothing names.
   */
  async abort(ctx: ImportContext, id: string): Promise<void> {
    const record = await this.rowOf(ctx, id)
    const now = new Date()
    // A commit in flight is writing the very rows this would delete the bytes
    // for, and it holds no lock this could wait on. Refused rather than
    // queued: the commit either finishes and removes the import itself, or
    // fails and puts the state back, and the abort works a moment later.
    //
    // Unless nothing is in flight at all. A process that died mid-commit left
    // the row exactly as a live one leaves it, and refusing forever would make
    // the import unabortable and its bytes unreachable until the TTL removed
    // the only record of them.
    if (record.state === 'committing' && !isAbandoned(record, now)) {
      throw new WriteConflictException(BUSY_COMMITTING)
    }
    await this.reclaim(record)
    // The same lock a commit takes, taken for the same reason and released with
    // the row that `discard` deletes. Every abort, not only one that promoted:
    // `discard` removes the staged rows and the import itself, which a commit
    // that claimed this import a moment after the read above is now working
    // from — and the conditional write inside `claim` is what notices that
    // claim. A throw out of `discard` leaves the row `committing` until the
    // grace period makes it reclaimable, the state a process that died
    // mid-commit leaves, cleared by the same paths.
    if ((await this.claim(record, now)) === null) {
      throw new WriteConflictException(
        (await this.lostClaimTo(record)) === 'self' ? BUSY_COMMITTING : BUSY_PROJECT,
      )
    }
    await this.discard(record)
  }

  /**
   * Puts an abandoned claim back to `staging` before it is dealt with.
   *
   * Here so that every path into `discard` arrives with the same invariant,
   * that the import it is deleting is not one a commit holds. Usually `discard`
   * removes the row a moment later and this changes nothing anybody reads — but
   * an abort can be refused between the two, by a commit of the project that
   * has the lock, and then the row stays at `staging`. Which is the right place
   * for it: the claim it was carrying was dead, and the abort can be tried
   * again without waiting out its grace a second time.
   */
  private async reclaim(record: ProjectImportDocument): Promise<void> {
    if (record.state !== 'committing') return
    this.logger.warn(
      `Import ${record._id.toString()} was left committing since ` +
        `${record.committingSince?.toISOString() ?? 'an unrecorded moment'}; reclaiming it.`,
    )
    await this.setState(record, 'staging')
  }

  /** The shared half of an abort and a sweep. */
  private async discard(record: ProjectImportDocument): Promise<void> {
    const projectId = record.projectId.toString()
    // Which of these ids a row already names, asked now rather than assumed
    // from `reused`. A commit that answered 207 wrote the asset rows — they go
    // in with whichever environment reaches them first — and left the import
    // staged so the environment that failed could be retried. Giving up on it
    // instead must not take the bytes of the environment that worked: those
    // keys are what its pages are serving. `reused` only knows what was true at
    // staging time, which is why it is not the question.
    const written = await this.existingAssets(record)
    for (const asset of record.assets) {
      // Only what this import itself moved into place and no row has claimed: a
      // final key another import committed is theirs, whatever this one staged.
      // A sibling that promoted the same id owns the key now, see
      // `promotedElsewhere`.
      if (asset.reused || !asset.promoted || written.has(asset.id)) continue
      if (await this.promotedElsewhere(record, asset.id)) continue
      try {
        await this.store.deletePrefix(assetPrefix(projectId, asset.id))
      } catch (err) {
        // Logged and carried on: the row is going either way, and stopping
        // here would leave an import that can never be aborted. What is left
        // behind is bytes under a key no row names, which the next import of
        // the same archive overwrites.
        this.logger.error(
          `Could not remove the bytes of import ${record._id.toString()} asset ${asset.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        )
      }
    }
    try {
      await this.store.deletePrefix(importPrefix(projectId, record._id.toString()))
    } catch (err) {
      this.logger.error(
        `Could not remove the staging area of import ${record._id.toString()}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
    await this.staged.deleteMany({ importId: record._id }).exec()
    await this.imports.deleteOne({ _id: record._id }).exec()
  }

  /**
   * Which of this import's assets the collection already holds a row for.
   *
   * By `_id` alone, without `projectId`: an asset id is the primary key of the
   * whole collection, so a row under that id is a row naming those bytes
   * whoever owns it — and staging has already refused every id another project
   * was holding, so anything found here is one this import's own commit wrote.
   */
  private async existingAssets(record: ProjectImportDocument): Promise<ReadonlySet<string>> {
    const candidates = record.assets
      .filter((asset) => !asset.reused && asset.promoted)
      .map((asset) => asset.id)
    if (candidates.length === 0) return new Set()
    const rows = await this.assets
      .find({ _id: { $in: candidates } })
      .select({ _id: 1 })
      .lean<{ _id: string }[]>()
      .exec()
    return new Set(rows.map((row) => row._id))
  }

  /**
   * Whether any other import of this project has promoted the same id.
   *
   * Its move landed after ours, or its retry will meet whatever is there:
   * either way the final key is that import's to keep or to answer for, and
   * this one removing it would hand that commit rows naming nothing. A sibling
   * that is committing right now counts as much as a staged one — more, since
   * its rows are being written as this runs — so the query asks about every
   * import of the project but this one, whatever state it is in.
   */
  private async promotedElsewhere(
    record: ProjectImportDocument,
    assetId: string,
  ): Promise<boolean> {
    const other = await this.imports
      .exists({
        projectId: record.projectId,
        _id: { $ne: record._id },
        assets: { $elemMatch: { id: assetId, promoted: true, reused: false } },
      })
      .exec()
    return other !== null
  }

  /**
   * Which of the two things a `null` from `claim` meant.
   *
   * The index refusing the write is one of them: a sibling of the project holds
   * the commit lock. The other is this import's own commit taking the lock
   * between the read this caller started from and the claim, which the
   * conditional write answers by matching nothing rather than by throwing. The
   * row says which, and the two deserve different words — waiting for your own
   * commit and waiting for somebody else's are different problems.
   */
  private async lostClaimTo(record: ProjectImportDocument): Promise<'self' | 'sibling'> {
    const again = await this.imports
      .findById(record._id)
      .select({ state: 1 })
      .lean<{ state: string } | null>()
      .exec()
    return again?.state === 'committing' ? 'self' : 'sibling'
  }

  /**
   * Every import that has run out of time, removed with its bytes.
   *
   * The sweeper rather than the TTL index is what actually cleans an expired
   * import up, and the index is given an hour's grace behind it for exactly
   * that reason: the row is the only record of which bytes belong to this
   * import, so a TTL that deleted it first would orphan every one of them.
   *
   * Answers how many were discarded, not how many had expired: a pass that
   * finds a commit of the project in flight leaves that import for the next
   * one, and a caller counting work done must not count those.
   */
  async sweep(now: Date = new Date()): Promise<number> {
    // Never one that is committing. A long restore can outlive its own hour —
    // the TTL is sized for an import nobody finishes, not for one in the middle
    // of writing — and sweeping it would pull the bytes out from under a
    // transaction that is still using them. It is swept on the next pass, once
    // the commit has put the state back or removed the row itself.
    //
    // Except one whose claim has run out of grace, which is the process that
    // died holding it. Nothing is going to put that state back, and skipping it
    // forever would leave the bytes to be orphaned by the TTL index — which
    // removes the row, and with it the only record of which bytes were its.
    const expired = await this.imports
      .find({
        expiresAt: { $lte: now },
        $or: [{ state: { $ne: 'committing' } }, abandonedClaim(now)],
      })
      .exec()
    let swept = 0
    for (const record of expired) {
      await this.reclaim(record)
      // The same lock an abort takes, for every import, for the same reason; a
      // pass that cannot have it leaves the import for the next one.
      if ((await this.claim(record, now)) === null) {
        const holder =
          (await this.lostClaimTo(record)) === 'self'
            ? 'it is being committed'
            : 'a sibling is committing'
        this.logger.warn(`Import ${record._id.toString()} has expired but ${holder}; next pass.`)
        continue
      }
      await this.discard(record)
      swept += 1
    }
    return swept
  }

  /**
   * The staged documents of one environment, in key then locale order, each
   * with its whole history: the parts `stagingRows` cut it into, joined in
   * `part` order. A row staged before `part` existed has none and sorts first,
   * which is right — it was the whole history.
   */
  async stagedOf(importId: Types.ObjectId, env: string): Promise<StagedDocument[]> {
    const rows = await this.staged
      .find({ importId, env })
      .sort({ key: 1, locale: 1, part: 1 })
      .lean<ImportDocument[]>()
      .exec()
    const documents: StagedDocument[] = []
    for (const row of rows) {
      const last = documents.at(-1)
      if (last !== undefined && last.key === row.key && last.locale === row.locale) {
        for (const version of row.versions) last.versions.push(version)
        continue
      }
      const { key, locale, document, published, versions } = row
      documents.push({ key, locale, document, published, versions: [...versions] })
    }
    return documents
  }

  /** Records that one environment is written, so a retry skips it. */
  async markCommitted(record: ProjectImportDocument, env: string): Promise<void> {
    await this.imports.updateOne({ _id: record._id }, { $addToSet: { committed: env } }).exec()
  }

  /** Recorded before the move, for the reason the field's comment gives. */
  async markPromoted(record: ProjectImportDocument, assetId: string): Promise<void> {
    await this.imports
      .updateOne({ _id: record._id, 'assets.id': assetId }, { $set: { 'assets.$.promoted': true } })
      .exec()
  }

  /** Back to `needed`: the bytes are gone and only the client has them. */
  async markMissing(record: ProjectImportDocument, assetId: string): Promise<void> {
    await this.imports
      .updateOne(
        { _id: record._id, 'assets.id': assetId },
        { $set: { 'assets.$.received': false, 'assets.$.promoted': false } },
      )
      .exec()
  }

  /**
   * Moves the import's state, and releases the claim on the way out.
   *
   * `committingSince` is what makes an abandoned commit recognisable, so it is
   * cleared by the same write that stops the import being one — leaving it set
   * on a row back in `staging` would make the next sweep think a commit was
   * running when none is.
   */
  async setState(record: ProjectImportDocument, state: ProjectImport['state']): Promise<void> {
    const claim = state === 'committing' ? {} : { committingSince: null }
    await this.imports.updateOne({ _id: record._id }, { $set: { state, ...claim } }).exec()
  }

  /**
   * Takes an import from `staging` to `committing`, or answers `null`.
   *
   * One conditional update rather than a read and a write, because the read and
   * the write are what two commits arriving together both pass: both would see
   * `staging`, both would set `committing`, and both would run the transactions
   * — against a unique index that lets exactly one of them win, half way
   * through. The condition is the claim, and the loser is told to wait.
   *
   * And one import per **project**, not per import id, which the partial unique
   * index on the schema is what enforces. Two imports of one project can name
   * the same asset id for different bytes — they are checked against committed
   * rows at staging, and neither of them is committed yet — so two commits
   * running side by side would each promote their own object to the same final
   * key and one would leave its rows naming the other's bytes. Serialised
   * instead: the second is told to wait, exactly as a second commit of one
   * import is.
   *
   * Waiting for a sibling that is going to finish, though, and not for one
   * whose process died. The index knows only that the project is taken, so a
   * refusal is followed by a look at who is holding it: a claim past its grace
   * is put back the way `reclaim` puts this import's own back, and the write is
   * tried once more. Without that, an abort of an import the dead sibling has
   * nothing to do with would be refused for the rest of that sibling's hour —
   * and the abort is the one call an operator has.
   */
  async claim(
    record: ProjectImportDocument,
    now: Date = new Date(),
  ): Promise<ProjectImportDocument | null> {
    try {
      return await this.takeClaim(record, now)
    } catch (err) {
      // Another import of this project is committing. The index is the answer
      // rather than a read of the project's rows, for the reason every other
      // claim here is a conditional write: a read that found nothing is a read
      // two requests can both pass.
      if (!isDuplicateKeyOn(err, 'projectId')) throw err
    }
    // The index allows one `committing` row per project, so the one it just
    // refused this write for is the one this finds — or nothing, meaning a live
    // commit holds the project and the caller is told to wait.
    const stale = await this.imports
      .findOne({ projectId: record.projectId, _id: { $ne: record._id }, ...abandonedClaim(now) })
      .exec()
    if (stale === null) return null
    await this.reclaim(stale)
    try {
      // Once. A second refusal is a live commit that arrived in between, which
      // is the ordinary answer rather than something to keep chasing.
      return await this.takeClaim(record, now)
    } catch (err) {
      if (isDuplicateKeyOn(err, 'projectId')) return null
      throw err
    }
  }

  /** The conditional write itself, which the index may refuse by throwing. */
  private async takeClaim(
    record: ProjectImportDocument,
    now: Date,
  ): Promise<ProjectImportDocument | null> {
    return await this.imports
      .findOneAndUpdate(
        // A claim nobody released is a claim going spare: the condition takes
        // `staging` or a `committing` that has run out of grace, so the process
        // that died does not hold the import for the rest of its hour.
        {
          _id: record._id,
          $or: [{ state: 'staging' }, abandonedClaim(now)],
        },
        { $set: { state: 'committing', committingSince: now } },
        { returnDocument: 'after' },
      )
      .exec()
  }

  /** Everything a finished import leaves behind: nothing. */
  async finish(record: ProjectImportDocument): Promise<void> {
    // The staging area is surplus once every environment is written: whatever
    // was promoted now sits under its final key, and a reused asset never came
    // through here at all. Logged rather than thrown, as `discard` does it: the
    // restore has succeeded, and a storage blip on the way to tidying up must
    // not answer a written project with a 500. What is left behind is a copy of
    // bytes that are now under their final key too — unreachable, since nothing
    // serves an import prefix, and reported here so an operator can see it.
    try {
      await this.store.deletePrefix(
        importPrefix(record.projectId.toString(), record._id.toString()),
      )
    } catch (err) {
      this.logger.error(
        `Could not remove the staging area of import ${record._id.toString()}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
    await this.staged.deleteMany({ importId: record._id }).exec()
    await this.imports.deleteOne({ _id: record._id }).exec()
  }
}

/** How many staged rows go into one `insertMany`. */
const INSERT_BATCH = 500

/**
 * The most one staging row may weigh: Mongo's 16 MB, less 16 KB for what
 * Mongoose adds to the row (`_id`, `__v`) and for rounding in the sizing.
 */
const STAGED_ROW_BYTES = 16 * 1024 * 1024 - 16 * 1024

/**
 * Whether this row's `committing` claim is one no process is behind any more.
 *
 * A missing `committingSince` counts as abandoned rather than as fresh: a row
 * in `committing` with nothing recording when is precisely the wedge this
 * exists to clear — an import staged by a build that predates the field, or one
 * written by a path that forgot to stamp it. Erring the other way would leave
 * exactly the rows that cannot be fixed by waiting.
 */
function isAbandoned(record: ProjectImportDocument, now: Date): boolean {
  const since = record.committingSince
  if (!since) return true
  return now.getTime() - since.getTime() >= IMPORT_COMMIT_GRACE_MS
}

/** The same question as a query fragment, for `claim` and `sweep`. */
function abandonedClaim(now: Date): Record<string, unknown> {
  const cutoff = new Date(now.getTime() - IMPORT_COMMIT_GRACE_MS)
  return {
    state: 'committing',
    $or: [{ committingSince: { $lte: cutoff } }, { committingSince: null }],
  }
}
