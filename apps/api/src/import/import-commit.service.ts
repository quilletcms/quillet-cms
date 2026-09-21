import { HttpException, Inject, Injectable, Logger } from '@nestjs/common'
import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { assetIdsOf, collectAssetReferences } from '../assets/asset-references'
import { AssetUrls } from '../assets/asset-urls'
import { collectMarkdownAssetReferences, MARKDOWN_TYPES } from '../assets/markdown-asset-references'
import { AssetFoldersService } from '../assets/folders/asset-folders.service'
import { normaliseFolderName } from '../assets/folders/folder-name'
import {
  AssetFolder,
  type AssetFolderDocument,
} from '../assets/folders/schemas/asset-folder.schema'
import { Asset, type AssetDocument } from '../assets/schemas/asset.schema'
import type { AssetContext } from '../assets/assets.service'
import { ASSET_STORE, importKey, originalKey, type AssetStore } from '../assets/store/asset-store'
import { FieldValidationException, type FieldErrors } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { scopeOf, type ContentContext } from '../documents/context'
import { isLostRace, MAX_ATTEMPTS } from '../documents/documents.service'
import { FoldersService } from '../documents/folders.service'
import { effectiveSchemaOf, NO_KEY_BINDING } from '../documents/views'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { EnvironmentsService } from '../environments/environments.service'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { previewOf } from '../schemas/preview'
import { collectReferences, refKeysOf } from '../schemas/references'
import { linkRefsOf } from '../schemas/links'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { SchemaValidationService } from '../schemas/schema-validation.service'
import { newSchemaBatchCache, SchemasService } from '../schemas/schemas.service'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from './import.events'
import {
  bodyOf,
  COULD_NOT_COMMIT,
  type ArchivedDocument,
  type ArchivedVersion,
  type CommitImportInput,
} from './inputs'
import { AssetConflictException, AssetsMissingException } from './errors'
import { ImportsService, type ImportContext } from './imports.service'
import type { ImportDocumentDocument } from './schemas/import-document.schema'
import type { ImportAsset, ProjectImportDocument } from './schemas/import.schema'

/** One restored document the schemas now in force refuse. */
export type ImportWarning = { env: string; key: string; locale: string; errors: FieldErrors }

/** One environment whose transaction was rolled back. */
export type ImportFailure = { env: string; error: string }

/** What the commit route answers, and the status it answers with. */
export type ImportCommitView = {
  committed: string[]
  counts: { documents: number; versions: number; assets: number; published: number }
  warnings: ImportWarning[]
  failed?: ImportFailure[]
}

/** What a second commit of an import already inside its transactions is told. */
const ALREADY_COMMITTING = 'This import is already being committed; wait for it to finish.'

/** What a retry lost on every attempt is told. */
const COMMIT_RACE_LOST = 'Another writer reached this environment first; try the commit again.'

/** The sentence a commit naming an environment the import did not stage gets. */
const NOT_STAGED = 'This import does not carry that environment.'

/** What an environment whose transaction failed for no reason we name is told. */
const COULD_NOT_WRITE_ENV =
  'This environment could not be written; nothing of it was kept. See the server log.'

/** What an environment whose schema check could not run at all is told. */
const validationUnavailable = (reason: string): string =>
  `Schema validation could not run: ${reason}`

/** The detail of a failure, for the log and never for the answer. */
function detailOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * What a failed environment is told, which is never a raw error message.
 *
 * A refusal this code raised on purpose carries a sentence written for a
 * caller, and that is passed through. Anything else — a driver error, a bug —
 * says only that the environment was not written: an `err.message` on the wire
 * is an internal detail the caller cannot act on, and the log has the whole of
 * it under the request's id.
 */
function failureFor(err: unknown): string {
  if (err instanceof HttpException) {
    const body = err.getResponse()
    if (typeof body === 'string') return body
    if (typeof body === 'object' && body !== null && 'message' in body) {
      const { message } = body as { message?: unknown }
      if (typeof message === 'string') return message
    }
  }
  return COULD_NOT_WRITE_ENV
}

/**
 * The sentence a collision on `(projectId, envId, key, locale)` earns.
 *
 * Staging refuses a target that holds anything, so reaching this means
 * something was written into the environment between the stage and the commit.
 * Naming the document is what makes that actionable — "another writer reached
 * this environment first" is true and tells nobody which one.
 */
function collisionOf(err: unknown): string | null {
  if (!isDuplicateKeyOn(err, 'key')) return null
  const { keyValue } = err as { keyValue?: Record<string, unknown> }
  const key = typeof keyValue?.key === 'string' ? keyValue.key : null
  if (key === null) return null
  const locale = typeof keyValue?.locale === 'string' ? ` (${keyValue.locale})` : ''
  return `This environment already holds "${key}"${locale}; an import writes into an empty one.`
}

/** The whole object through sha256, on the one path that has to read it. */
async function sha256Of(stream: Readable): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/**
 * The transaction that puts an environment back.
 *
 * Its own service rather than more of `ImportsService`, because the two halves
 * answer different questions: staging is validation, and this is a write path
 * that reuses the primitives a save and a publish are built from —
 * `FoldersService` for the folder defaults a binding is resolved through,
 * `SchemasService` for the preview field and the link paths a body's derived
 * fields come from, `SchemaValidationService` for the warnings the answer
 * carries.
 *
 * What is deliberately *not* reused is `DocumentsService.writeInSession`. That
 * method's job is to decide what a new version should be — it sanitises, it
 * validates, it appends, it stamps the actor and the clock — and every one of
 * those decisions is exactly what a restore must not make. The rows are written
 * here instead, field for field from the archive, and only the *derived* fields
 * are recomputed with the same functions a save uses: `refs`, `publishedRefs`,
 * `assets`, `preview` and the binding stamp are the body read a second way, so
 * a restore that copied them could restore a lie.
 */
@Injectable()
export class ImportCommitService {
  private readonly logger = new Logger(ImportCommitService.name)

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @InjectModel(AssetFolder.name) private readonly folders: Model<AssetFolderDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    private readonly imports: ImportsService,
    private readonly assetFolders: AssetFoldersService,
    // For the Markdown walk: an imported `md` body names its images by URL.
    private readonly assetUrls: AssetUrls,
    private readonly environments: EnvironmentsService,
    private readonly contentFolders: FoldersService,
    private readonly schemas: SchemasService,
    private readonly validation: SchemaValidationService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Every staged environment, or the ones named, each in a transaction of its
   * own.
   *
   * One transaction *per environment* rather than one for the archive, which is
   * the decision this whole answer shape follows from: a restore of a project
   * with four environments is four times as much work as any one of them, and a
   * single transaction over the lot would be the largest write this API can
   * make — long enough to lose a race with anything, and all-or-nothing over
   * work that has no reason to be atomic across environments. So one failing
   * environment aborts only itself, the answer names it, and the import stays
   * staged so that environment alone can be retried.
   */
  async commit(
    ctx: ImportContext,
    id: string,
    input: CommitImportInput,
  ): Promise<{ status: number; view: ImportCommitView }> {
    const found = await this.imports.rowOf(ctx, id)
    // Both refusals before the claim, so an archive that cannot be committed
    // does not leave an import marked `committing` for the next caller.
    const targets = this.targetsOf(found, input)
    this.imports.assertReceived(found)

    // One import of this project at a time, not one commit of this import: the
    // promotion below moves objects to keys another staged import may name too.
    const record = await this.imports.claim(found)
    if (!record) throw new WriteConflictException(ALREADY_COMMITTING)

    const counts = { documents: 0, versions: 0, assets: 0, published: 0 }
    const committed: string[] = []
    const warnings: ImportWarning[] = []
    const failed: ImportFailure[] = []
    try {
      // Before any environment: the rows each environment writes name the final
      // keys, so the objects have to be there first. A refusal here leaves the
      // import staged, as the `finally` below arranges.
      await this.promoteAssets(ctx, record)
      // Outside every transaction, and once: a media folder is a project-level
      // row that two environments of one import both point at, so creating it
      // inside the first environment's transaction would roll it back with that
      // environment and leave the second one's assets homeless. Idempotent by
      // name path, so a retry finds what the last attempt made.
      const folders = await this.restoreFolders(ctx, record)

      for (const env of targets) {
        let written
        try {
          written = await this.commitEnvironment(ctx, record, env, folders)
        } catch (err) {
          this.logger.error(
            `Import ${record._id.toString()} failed on ${env}: ${detailOf(err)}`,
            err instanceof Error ? err.stack : undefined,
          )
          failed.push({ env, error: failureFor(err) })
          continue
        }
        counts.documents += written.documents
        counts.versions += written.versions
        counts.assets += written.assets
        counts.published += written.published
        committed.push(env)
        await this.imports.markCommitted(record, env)
        // Only now, and outside the `try` above. Both of these run *after* a
        // transaction that has already committed, so a throw from either is a
        // fact about a cache listener or a schema, not about the write — and
        // reporting the environment as `failed` over one would be a lie that
        // costs something: `markCommitted` would be skipped, and the retry the
        // answer invites would collide with the rows this attempt just wrote.
        await this.afterCommit(ctx, env, written.documents, warnings)
      }
    } finally {
      // Back to `staging` whatever happened, so a failed environment can be
      // retried; a clean run deletes the import below and this is moot.
      await this.imports.setState(record, 'staging')
    }

    if (failed.length === 0) {
      const remaining = record.environments
        .map((environment) => environment.key)
        .filter((key) => !committed.includes(key) && !record.committed.includes(key))
      // Nothing staged is left to write, so nothing staged is left to keep:
      // the rows go now rather than sitting out the hour, and the bytes stay
      // where they are because rows now name them.
      if (remaining.length === 0) await this.imports.finish(record)
      return { status: 200, view: { committed, counts, warnings } }
    }
    return { status: 207, view: { committed, counts, warnings, failed } }
  }

  /** The environments this call is for, refusing any the import did not stage. */
  private targetsOf(record: ProjectImportDocument, input: CommitImportInput): string[] {
    const staged = record.environments.map((environment) => environment.key)
    if (!input.environments) return staged.filter((key) => !record.committed.includes(key))
    const fields: FieldErrors = {}
    input.environments.forEach((key, index) => {
      if (!staged.includes(key)) fields[`environments.${index}`] = NOT_STAGED
    })
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_COMMIT)
    return input.environments.filter((key) => !record.committed.includes(key))
  }

  /**
   * The archive's media folders, matched to this project's by **name path**.
   *
   * Ids are not preserved, and deliberately: a folder is an authoring
   * convenience that nothing points at by id except the asset rows this same
   * commit writes, so matching by the path a person reads — `Brand/Logos` —
   * restores the tree somebody built without inventing a second identity for
   * it. An existing folder of the same *normalised* name under the same parent
   * is used as it stands; anything missing is created.
   *
   * Created through `AssetFoldersService` rather than by inserting a row, so
   * the name rules, the normalisation and the depth cap live in one place and a
   * restored folder is indistinguishable from one somebody made by hand. The
   * match has to use the normalised name for the same reason: the service
   * stores `" Brand "` as `Brand`, so comparing the raw archived string would
   * miss the folder it just created and try to create it again.
   *
   * Resolved parents-first and **iteratively**. Staging refuses an archive
   * whose folder tree has a loop in it, so the walk below has an end — but this
   * runs on a shared process, and a recursion that trusted that would be one
   * bad row away from a request that never returns. The explicit stack is the
   * seatbelt: a folder already on it is a cycle, and it stops.
   */
  private async restoreFolders(
    ctx: ImportContext,
    record: ProjectImportDocument,
  ): Promise<Map<string, Types.ObjectId | null>> {
    const archived = record.folders as { id: string; name: string; parentId: string | null }[]
    const mapped = new Map<string, Types.ObjectId | null>()
    if (archived.length === 0) return mapped
    const byId = new Map(archived.map((folder) => [folder.id, folder]))
    const assetCtx: AssetContext = { project: ctx.project, actor: ctx.actor }

    for (const start of archived) {
      if (mapped.has(start.id)) continue
      // The chain from this folder up to the first ancestor already mapped, a
      // root, or something the archive does not carry — then unwound, so every
      // parent is created before the child that names it.
      const chain: { id: string; name: string; parentId: string | null }[] = []
      const onStack = new Set<string>()
      let at: { id: string; name: string; parentId: string | null } | undefined = start
      while (at !== undefined && !mapped.has(at.id) && !onStack.has(at.id)) {
        chain.push(at)
        onStack.add(at.id)
        at = at.parentId === null ? undefined : byId.get(at.parentId)
      }

      for (const folder of chain.reverse()) {
        // A folder the archive names as a parent and does not carry, or one
        // whose chain closed on itself: the asset lands at the project root
        // rather than the commit failing over a tree nobody can see.
        const parentId = folder.parentId === null ? null : (mapped.get(folder.parentId) ?? null)
        mapped.set(folder.id, await this.folderFor(assetCtx, parentId, folder.name))
      }
    }
    return mapped
  }

  /**
   * One folder of this project under `parentId`, reused or created.
   *
   * The read is by the normalised name because that is what is stored; the
   * create is the service's, so a name this project would refuse is refused the
   * same way here as on the folders route. A `DUPLICATE_NAME` out of the create
   * means another writer took the pair between the read and the write, so the
   * answer is to read again rather than to fail the restore.
   */
  private async folderFor(
    ctx: AssetContext,
    parentId: Types.ObjectId | null,
    rawName: string,
  ): Promise<Types.ObjectId | null> {
    const name = normaliseFolderName(rawName)
    if (name === null) {
      // Staging refuses these, so reaching here means an archive staged by an
      // older build. The asset lands at the root rather than the restore dying.
      this.logger.warn(`Import skipped a folder this project would not name: ${rawName}`)
      return null
    }
    const find = () =>
      this.folders.findOne({ projectId: ctx.project._id, parentId, name }).select({ _id: 1 }).exec()

    const existing = await find()
    if (existing) return existing._id
    try {
      const created = await this.assetFolders.create(ctx, {
        name,
        parentId: parentId === null ? null : parentId.toString(),
      })
      return new Types.ObjectId(created.id)
    } catch (err) {
      if (!(err instanceof FieldValidationException)) throw err
      const raced = await find()
      if (raced) return raced._id
      throw err
    }
  }

  /** One environment, in one transaction, retried on a lost race as a push is. */
  private async commitEnvironment(
    ctx: ImportContext,
    record: ProjectImportDocument,
    env: string,
    folders: Map<string, Types.ObjectId | null>,
  ): Promise<{ documents: number; versions: number; assets: number; published: number }> {
    const environment = await this.environments.byKey(ctx.project._id.toString(), env)
    const content: ContentContext = {
      project: ctx.project,
      environment,
      actor: ctx.actor,
      role: null,
    }
    const staged = await this.imports.stagedOf(record._id, env)

    for (let attempt = 1; ; attempt++) {
      const session = await this.connection.startSession()
      try {
        let written = { documents: 0, versions: 0, assets: 0, published: 0 }
        await session.withTransaction(async () => {
          // Reset rather than accumulated: `withTransaction` runs the callback
          // again on a transient error, and a second run must not count the
          // first one's rows twice.
          written = { documents: 0, versions: 0, assets: 0, published: 0 }
          written.assets = await this.writeAssets(session, ctx, record, folders)
          const rows = await this.writeDocuments(session, content, staged)
          written.documents = rows.documents
          written.versions = rows.versions
          written.published = rows.published
          await this.deriveFields(session, content, staged)
        })
        return written
      } catch (err) {
        if (!isLostRace(err)) throw err
        if (attempt < MAX_ATTEMPTS) continue
        // A write conflict is a race and deserves the retry above. A duplicate
        // document key is not: the environment holds that key, and no number of
        // attempts changes it — so the caller is told which document is in the
        // way rather than to try again.
        throw new WriteConflictException(collisionOf(err) ?? COMMIT_RACE_LOST)
      } finally {
        await session.endSession()
      }
    }
  }

  /**
   * Every received object moved from the import's own key to the one its row
   * will name — once, before the first environment, and inside the claim so
   * two commits cannot both move.
   *
   * A row already under an archived id is another import's, or a retry of this
   * one: the same bytes mean nothing to do, different bytes mean the archive
   * cannot be committed at all, which is the 409 staging would have given had
   * the row existed then. An object missing from both keys is one this
   * process lost between the flag and the move; the asset goes back to
   * `needed` so the client can send it again.
   */
  private async promoteAssets(ctx: ImportContext, record: ProjectImportDocument): Promise<void> {
    const projectId = ctx.project._id.toString()
    const pending = record.assets.filter((asset) => !asset.reused && asset.received)
    if (pending.length === 0) return
    const rows = await this.assets
      .find({ _id: { $in: pending.map((asset) => asset.id) } })
      .select({ _id: 1, sha256: 1 })
      .lean<{ _id: string; sha256: string }[]>()
      .exec()
    const held = new Map(rows.map((row) => [row._id, row.sha256]))
    const conflicts = pending
      .filter((asset) => held.has(asset.id) && held.get(asset.id) !== asset.sha256)
      .map((asset) => ({
        id: asset.id,
        reason: 'This project already holds a different file under that id.',
      }))
    if (conflicts.length > 0) throw new AssetConflictException(conflicts)

    const lost: string[] = []
    for (const asset of pending) {
      if (held.has(asset.id)) continue
      const from = importKey(projectId, record._id.toString(), asset.id)
      const to = originalKey(projectId, asset.id)
      if ((await this.store.head(from)) === null) {
        const there = await this.store.head(to)
        // Neither key holds them: the bytes are on the client and nowhere else.
        if (there === null) {
          lost.push(asset.id)
          continue
        }
        // Something at the final key and nothing at ours, which is a much
        // narrower case than it looks. An import that has not promoted still
        // holds its own object at `from` and so never arrives here: it takes
        // the move below, and that move overwrites whatever an orphaned
        // promotion left at the final key — a sibling import that moved its
        // bytes there and then lost every environment. That is the consistent
        // outcome, not a lost write: this commit's own rows, written a moment
        // later, describe the bytes that actually landed, and when the sibling
        // retries it meets that row in the `held` check above and is refused
        // for the id it can no longer have.
        //
        // So the only ways to be standing here are this import's own retry
        // after a crash between the move and the rows — `promoted` is the
        // record of that move — and a staging object removed by something
        // outside this API. The length is the archive's own, verified on the
        // way in, so an object of another length under this id is not what
        // this attempt put there. Equal length and different bytes is what a
        // sibling that promoted the same id and then lost every environment
        // leaves behind, and two such failures in a row are an ordinary
        // afternoon, not tampering. So the object is read and hashed — on this
        // branch only, which is a retry after a crash, so the cost is paid
        // rarely and never by a commit that went right the first time. What it
        // costs then is one pass over each asset that retry finds already
        // promoted, not over the archive.
        const foreign = () =>
          new AssetConflictException([
            { id: asset.id, reason: 'Another import left different bytes under that id.' },
          ])
        if (!asset.promoted || there.size !== asset.size) throw foreign()
        const object = await this.store.get(to)
        if (object === null || (await sha256Of(object.stream)) !== asset.sha256) throw foreign()
        continue
      }
      await this.imports.markPromoted(record, asset.id)
      await this.store.move(from, to)
    }
    if (lost.length > 0) {
      for (const id of lost) await this.imports.markMissing(record, id)
      throw new AssetsMissingException(lost)
    }
  }

  /**
   * The asset rows the archive needs, with the id it gave them.
   *
   * Idempotent, and read inside the transaction each time, for the reason the
   * per-environment shape makes necessary: the rows are written by whichever
   * environment commits first, and an environment that failed and is being
   * retried must find them already there rather than write them twice.
   *
   * `storageKey` is the key `promoteAssets` moved the bytes to before the first
   * environment, so nothing is copied here — the row starts naming an object
   * that is already in the store, under the key it will always have. `timestamps: false` because `createdAt` is the
   * archive's: an import restores a timeline, and stamping every file with the
   * moment of the restore is exactly the loss backup exists to prevent.
   */
  private async writeAssets(
    session: ClientSession,
    ctx: ImportContext,
    record: ProjectImportDocument,
    folders: Map<string, Types.ObjectId | null>,
  ): Promise<number> {
    const wanted = record.assets.filter((asset) => !asset.reused)
    if (wanted.length === 0) return 0
    const existing = await this.assets
      .find({ _id: { $in: wanted.map((asset) => asset.id) } })
      .select({ _id: 1 })
      .session(session)
      .lean<{ _id: string }[]>()
      .exec()
    const held = new Set(existing.map((row) => row._id))
    const missing = wanted.filter((asset) => !held.has(asset.id))
    if (missing.length === 0) return 0

    await this.assets.create(
      missing.map((asset) => this.assetRow(ctx, asset, folders)),
      // `ordered` because mongoose refuses a multi-document `create` in a
      // session without it: inside a transaction the writes are applied one
      // after another anyway, and an unordered batch has no meaning there.
      { session, ordered: true, timestamps: false },
    )
    // The space the project is finally charged for, moved in the same
    // transaction as the rows: apart, a failure between them would leave a
    // project billed for files it does not have, or holding files it is not
    // billed for, with no route that could notice either.
    await this.projects
      .updateOne(
        { _id: ctx.project._id },
        { $inc: { assetBytes: missing.reduce((total, asset) => total + asset.size, 0) } },
      )
      .session(session)
      .exec()
    return missing.length
  }

  /** One archived asset as the row it becomes. */
  private assetRow(
    ctx: ImportContext,
    asset: ImportAsset,
    folders: Map<string, Types.ObjectId | null>,
  ): Record<string, unknown> {
    const projectId = ctx.project._id
    return {
      _id: asset.id,
      projectId,
      name: asset.name,
      filename: asset.filename,
      mime: asset.mime,
      size: asset.size,
      sha256: asset.sha256,
      width: asset.width,
      height: asset.height,
      animated: asset.animated,
      alt: asset.alt,
      visibility: asset.visibility,
      folderId: asset.folderId === null ? null : (folders.get(asset.folderId) ?? null),
      storageKey: originalKey(projectId.toString(), asset.id),
      createdBy: asset.createdBy,
      createdAt: asset.createdAt,
      updatedAt: asset.updatedAt ?? asset.createdAt,
    }
  }

  /**
   * Every document of one environment, and every version of each.
   *
   * Schema documents first, in key order, and the project's default locale
   * before every other locale — the ordering a push uses, and for the same
   * reason: the binding a body is measured by is read from the environment as
   * it stands *in this transaction*, so a component has to be there before
   * anything bound to it, and a key's default-locale row before its
   * translations. Nothing here validates a body, but `deriveFields` resolves
   * every binding through the same reader, and it reads what this loop has
   * written.
   */
  private async writeDocuments(
    session: ClientSession,
    ctx: ContentContext,
    staged: ImportDocumentDocument[],
  ): Promise<{ documents: number; versions: number; published: number }> {
    let versions = 0
    let published = 0
    for (const row of this.inWriteOrder(ctx, staged)) {
      const archived = row.document as ArchivedDocument['document']
      const [document] = await this.documents.create(
        [
          {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            key: row.key,
            locale: row.locale,
            type: archived.type,
            title: archived.title ?? null,
            order: archived.order ?? 0,
            tags: archived.tags ?? [],
            // The row's *own* `searchable`, not the resolved one the view
            // reports: `searchableSource: 'folder'` means the document decided
            // nothing, and restoring the resolved boolean would turn every
            // inherited value into a decision about the document that the
            // folder could no longer change.
            searchable: ownSearchable(archived),
            schemaName: archived.schema ?? null,
            createdBy: archived.createdBy,
            createdAt: new Date(archived.createdAt),
            updatedAt: new Date(archived.updatedAt),
          },
        ],
        { session, timestamps: false },
      )

      const archivedVersions = row.versions as ArchivedVersion[]
      const made = await this.versions.create(
        archivedVersions.map((version) => ({
          documentId: document._id,
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          number: version.number,
          content: bodyOf(version),
          contentHash: version.contentHash,
          message: version.message ?? null,
          createdBy: version.createdBy,
          createdAt: new Date(version.createdAt),
          publishedAt: version.publishedAt === null ? null : new Date(version.publishedAt),
          unpublishedAt: version.unpublishedAt === null ? null : new Date(version.unpublishedAt),
        })),
        { session, ordered: true },
      )
      versions += made.length

      // The newest version is the draft head, and the publish pointer is
      // whichever number the archive said was live — which is the whole point
      // of this route existing: a lossy restore can only ever publish the head.
      const newest = made.reduce((latest, version) =>
        version.number > latest.number ? version : latest,
      )
      const live = row.published === null ? null : made.find((v) => v.number === row.published)
      document.currentVersionId = newest._id
      document.publishedVersionId = live?._id ?? null
      if (live) published += 1
      await document.save({ session, timestamps: false })
    }
    return { documents: staged.length, versions, published }
  }

  /**
   * The order the rows have to be written in: components, then the default
   * locale, then everything else — each group in key order.
   */
  private inWriteOrder(
    ctx: ContentContext,
    staged: ImportDocumentDocument[],
  ): ImportDocumentDocument[] {
    const rank = (row: ImportDocumentDocument): number => {
      if (row.key.startsWith(SCHEMAS_PREFIX)) return 0
      return row.locale === ctx.project.defaultLocale ? 1 : 2
    }
    return [...staged].sort(
      (a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key) || a.locale.localeCompare(b.locale),
    )
  }

  /**
   * The ids `assets[]` holds for one restored body, by the walk its type asks
   * for: a Markdown or text body names its files by URL (§6), a json one by
   * `{ "$asset" }`. Derived here so an imported page's images are protected
   * the moment the commit lands, rather than the next time somebody saves it.
   */
  private assetIdsIn(projectSlug: string, type: string, body: unknown): string[] {
    return assetIdsOf(
      MARKDOWN_TYPES.has(type)
        ? collectMarkdownAssetReferences(body, this.assetUrls.matcherFor(projectSlug))
        : collectAssetReferences(body),
    )
  }

  /**
   * `refs`, `publishedRefs`, `assets`, `preview` and the binding stamp — the
   * body read a second way, for every row this environment has just gained.
   *
   * A second pass rather than part of the first, because every one of these is
   * resolved against the environment *as a whole*: a folder's `defaultSchema`
   * comes from an `_index` that may sort after the document it binds, a key's
   * binding comes from its default-locale row, and a preview field comes from a
   * component that has to be readable in the session. Deriving them as each row
   * landed would answer from a half-restored environment.
   *
   * Recomputed rather than copied, which is the rule the whole commit follows:
   * the archive's authorship and timestamps are facts about the past and are
   * restored as they were, and these five are the body read again — a restore
   * that copied them could put back a `refs[]` that disagrees with the content
   * beside it, and `refs[]` is what the delete guard and the cache invalidation
   * both answer from.
   */
  private async deriveFields(
    session: ClientSession,
    ctx: ContentContext,
    staged: ImportDocumentDocument[],
  ): Promise<void> {
    const scope = scopeOf(ctx)
    const cache = newSchemaBatchCache()
    const settings = await this.contentFolders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      staged.map((row) => row.key),
      ctx.project.defaultLocale,
      'current',
      session,
    )

    // The binding of each *key*, taken from its default-locale row, because
    // that is where a binding is written down (`effectiveSchemaOf`): a
    // translation that names no schema of its own is bound by the row beside
    // it, and reading each row on its own would leave every translation of the
    // archive bound to nothing — stored sanitised and served raw, which is the
    // invariant §8.5 exists to hold.
    const keyBindings = new Map<string, { schemaName: string | null; boundSchema: string | null }>()
    for (const row of staged) {
      if (row.locale !== ctx.project.defaultLocale) continue
      const archived = row.document as ArchivedDocument['document']
      const own = archived.schema ?? null
      keyBindings.set(row.key, {
        schemaName: own,
        boundSchema: effectiveSchemaOf(
          {
            key: row.key,
            type: archived.type,
            schemaName: own,
            boundSchema: null,
          },
          settings.get(row.key)?.defaultSchema ?? null,
          NO_KEY_BINDING,
        ).effectiveSchema,
      })
    }

    for (const row of staged) {
      const archived = row.document as ArchivedDocument['document']
      const versions = row.versions as ArchivedVersion[]
      const newest = versions[versions.length - 1]
      const live = row.published === null ? null : versions.find((v) => v.number === row.published)
      const effective =
        row.locale === ctx.project.defaultLocale
          ? (keyBindings.get(row.key)?.boundSchema ?? null)
          : effectiveSchemaOf(
              {
                key: row.key,
                type: archived.type,
                schemaName: archived.schema ?? null,
                boundSchema: null,
              },
              settings.get(row.key)?.defaultSchema ?? null,
              keyBindings.get(row.key) ?? NO_KEY_BINDING,
            ).effectiveSchema

      // A schema document holds rules rather than content: it derives nothing,
      // exactly as a save derives nothing for it. An md or text page has no
      // refs, links or preview either — but it does name assets, by URL, so
      // `assets` below is asked of every body that is not a schema (§6).
      const isSchema = row.key.startsWith(SCHEMAS_PREFIX)
      const derivable = archived.type === 'json' && !isSchema
      const links =
        derivable && effective !== null
          ? await this.schemas.linkPaths(scope, effective, 'current', { session, cache })
          : []
      const refsOf = (body: unknown): string[] =>
        derivable ? refKeysOf([...collectReferences(body), ...linkRefsOf(body, links)]) : []

      await this.documents
        .updateOne(
          {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            key: row.key,
            locale: row.locale,
          },
          {
            $set: {
              refs: refsOf(bodyOf(newest)),
              // What the *published* version points at, which is what a reader
              // is served: `refs` follows the draft, and the two are different
              // lists the moment a publish pointer is not at the head — which
              // is the case this route exists to be able to restore.
              publishedRefs: live ? refsOf(bodyOf(live)) : [],
              assets: isSchema
                ? []
                : this.assetIdsIn(ctx.project.slug, archived.type, bodyOf(newest)),
              preview:
                derivable && effective !== null
                  ? previewOf(
                      bodyOf(newest),
                      await this.schemas.previewFieldFor(scope, effective, 'current', {
                        session,
                        cache,
                      }),
                    )
                  : null,
              boundSchema: effective,
            },
          },
          // `timestamps: false`, because mongoose stamps `updatedAt` on an
          // update as well as on a save: these five fields are derived from a
          // body the archive already carried, so writing them is not an edit
          // and must not read as one. Without it every restored document would
          // come back with the moment of the restore as its last change, which
          // is precisely the loss this route exists to prevent.
          { timestamps: false },
        )
        .session(session)
        .exec()
    }
  }

  /**
   * What the restored environment fails to satisfy *now*.
   *
   * After the commit, never before it, and never a refusal. A restore puts back
   * what was valid when it was written; a component that has since gained a
   * required field is a fact about today, and refusing the restore over it
   * would make a backup unrestorable the moment its schemas moved on. So the
   * answer carries the report instead, worded exactly as the validate action
   * words it — the same reader, so the two can never disagree about what is
   * broken.
   */
  private async warningsOf(content: ContentContext, env: string): Promise<ImportWarning[]> {
    const warnings: ImportWarning[] = []
    const names = [...(await this.schemas.namesIn(content))].sort()
    for (const name of names) {
      try {
        const { results } = await this.validation.validateAll(content, name, 'current')
        for (const result of results) {
          if (result.valid) continue
          warnings.push({ env, key: result.key, locale: result.locale, errors: result.fields })
        }
      } catch (err) {
        // A component that will not compile is itself the warning: every
        // instance of it is unvalidatable, and reporting nothing would say the
        // restore was clean.
        warnings.push({
          env,
          key: `${SCHEMAS_PREFIX}${name}`,
          locale: content.project.defaultLocale,
          errors: { schema: detailOf(err) },
        })
      }
    }
    return warnings
  }

  /**
   * The two things that happen once an environment is written and recorded.
   *
   * Both are about an environment that already exists: the cache has to be told
   * and the operator has to hear what the schemas now in force make of what
   * arrived. Neither can undo the transaction, so neither is allowed to change
   * the answer — a listener that throws is a line in the log, not an
   * environment reported as rolled back when its rows are there.
   */
  private async afterCommit(
    ctx: ImportContext,
    env: string,
    documents: number,
    warnings: ImportWarning[],
  ): Promise<void> {
    let content: ContentContext
    try {
      const environment = await this.environments.byKey(ctx.project._id.toString(), env)
      content = { project: ctx.project, environment, actor: ctx.actor, role: null }
    } catch (err) {
      this.logger.error(`Import wrote ${env} and could not read it back: ${detailOf(err)}`)
      return
    }
    try {
      await this.announce(content, env, documents)
    } catch (err) {
      // The rows are committed and the cache is stale. Loud, because a reader
      // will be served the old answer until the entry times out.
      this.logger.error(`Import wrote ${env}; invalidating the cache failed: ${detailOf(err)}`)
    }
    try {
      warnings.push(...(await this.warningsOf(content, env)))
    } catch (err) {
      this.logger.error(`Import wrote ${env}; validating it afterwards failed: ${detailOf(err)}`)
      // Reported, not just logged. `warnings: []` is how an operator reads "the
      // schemas in force are happy with everything that arrived" — so a run
      // where the check never happened must not answer with the same thing it
      // answers when the check passed. The entry names no document because the
      // failure is about all of them.
      warnings.push({
        env,
        key: '',
        locale: '',
        errors: { schema: validationUnavailable(detailOf(err)) },
      })
    }
  }

  /**
   * What a committed environment tells the rest of the process.
   *
   * One event for the environment rather than one per document, and the cache
   * listener turns it into the purge a publish runs for a whole environment:
   * every content entry dropped and every listing retired by a generation bump.
   * A per-key invalidation would be one round trip per restored document to say
   * something one `INCR` says better — and the environment was empty a moment
   * ago, so there is nothing per-key to be careful about.
   *
   * After the transaction has committed, and awaited, exactly as a publish and
   * a push announce: a listener acting on an aborted transaction would purge
   * for a change the database rejected.
   */
  private async announce(ctx: ContentContext, env: string, documents: number): Promise<void> {
    const event: DocumentsImportedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      env,
      documents,
    }
    await this.events.emitAsync(DOCUMENTS_IMPORTED, event)
  }
}

/**
 * The `searchable` a *row* carries, from the view that reports the resolved one.
 *
 * `DocumentView.searchable` is the answer after inheritance and
 * `searchableSource` says which of the two it came from, so the row's own value
 * is `null` wherever the folder decided. Reading the pair is what keeps a
 * restored document inheriting from its folder instead of being pinned to
 * whatever that folder happened to say when the backup was taken.
 */
function ownSearchable(archived: ArchivedDocument['document']): boolean | null {
  if (archived.searchableSource === 'folder') return null
  return archived.searchable
}
