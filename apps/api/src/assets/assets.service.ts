import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import type { Actor } from '../auth/actor'
import { actorRef } from '../auth/actor'
import { AssetInUseException, type AssetReferrer } from '../common/errors/asset-in-use'
import { FieldValidationException } from '../common/errors/field-error'
import { QuotaExceededException } from '../common/errors/quota-exceeded'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { VisibilityMismatchException } from '../common/errors/visibility-mismatch'
import { ConfigService } from '../config/config.module'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { isAssetId, newAssetId } from './asset-id'
import { WebhooksOutbox } from '../webhooks/outbox'
import { MAX_ALT_LENGTH, normaliseAssetName, normalisedNameOrNull } from './asset-name'
import { collectAssetReferences } from './asset-references'
import { AssetUrls } from './asset-urls'
import { ASSET_CHANGED, type AssetChangedEvent } from './assets.events'
import { AssetFoldersService } from './folders/asset-folders.service'
import { NO_SUCH_FOLDER } from './folders/inputs'
import { isProbed, isStrippable, probeImage, stripRaster } from './image-probe'
import { collectMarkdownAssetReferences, MARKDOWN_TYPES } from './markdown-asset-references'
import {
  BAD_VISIBILITY,
  COULD_NOT_LIST,
  COULD_NOT_SAVE,
  COULD_NOT_UPLOAD,
  encodeAssetCursor,
  escapeRegExp,
  NO_SUCH_ASSET,
  type ListAssetsQuery,
  type PatchAssetInput,
} from './inputs'
import { Asset, type AssetDocument } from './schemas/asset.schema'
import { sniffMime } from './sniff'
import { scanSvg, UNSAFE_SVG } from './svg-scanner'
import { ASSET_STORE, assetPrefix, originalKey, type AssetStore } from './store/asset-store'
import type { UploadFile } from './upload-reader'
import { ASSET_VISIBILITIES, type AssetVisibility } from './visibility'
import { toAssetView, type AssetPage, type AssetReferencesView, type AssetView } from './views'

/** Who is asking, for which project. Project-level: no environment (§5). */
export type AssetContext = { project: ProjectDocument; actor: Actor }

export const MAX_USED_BY = 50
export const MAX_REFERENCES = 200

const NOT_RECOGNISED = 'This file type is not recognised.'
const notAllowed = (mime: string) => `Files of type "${mime}" are not allowed.`
const TOO_MANY_PIXELS = 'Images may be at most 50 megapixels.'
const UNREADABLE_IMAGE = 'This image could not be read.'

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function readWholeText(path: string): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path)) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name)

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name) private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    private readonly config: ConfigService,
    private readonly urls: AssetUrls,
    private readonly events: EventEmitter2,
    // One-directional: `AssetFoldersService` never imports this service, so
    // there is no cycle.
    private readonly folders: AssetFoldersService,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * The caller has already passed `ActorGuard` and `ProjectRoleGuard`, so they
   * may see the asset — but the browser's own `<img>`, which carries no session,
   * may not. Signing here is what makes the Media page draw a private file at
   * all; without it the grid would show a broken image for exactly the files
   * this feature adds.
   *
   * Written as "not public" rather than "is private", matching the delivery
   * route: a value that is neither today's `public` nor `private` must get a
   * signed URL, not an unsigned one nobody meant to hand out.
   */
  private view(ctx: AssetContext, asset: AssetDocument): AssetView {
    const url =
      asset.visibility !== 'public'
        ? this.urls.signedUrlOf(ctx.project.slug, asset.projectId.toString(), asset._id)
        : this.urls.urlOf(ctx.project.slug, asset._id)
    return toAssetView(asset, url, this.config.get().assets.imageWidths)
  }

  /**
   * Steps 3–7 of §5.2, in order; step 1 is the guard and step 2 is
   * `readUpload`. Every temp file is removed on the way out, whatever happened.
   */
  async upload(
    ctx: AssetContext,
    file: UploadFile,
    alt: string | undefined,
    visibility: string | undefined,
    folder: string | undefined,
  ): Promise<{ view: AssetView; created: boolean }> {
    // Opened before the *first* refusal, not after the last one. The three
    // checks below all throw, and the only thing this `finally` does is remove
    // temp files — so a throw from outside it left the spooled body, up to
    // `maxBytes` of it, in `os.tmpdir()` for good. `readUpload` does not cover
    // that either: it cleans up only for the outcomes it refuses itself.
    const temps = [file.path]
    try {
      if (alt !== undefined && alt.length > MAX_ALT_LENGTH) {
        throw new FieldValidationException(
          { alt: `Use at most ${MAX_ALT_LENGTH} characters.` },
          COULD_NOT_UPLOAD,
        )
      }
      // Judged here rather than in `readUpload`, so every reason a multipart
      // upload can be refused lives in one place.
      if (
        visibility !== undefined &&
        !(ASSET_VISIBILITIES as readonly string[]).includes(visibility)
      ) {
        throw new FieldValidationException({ visibility: BAD_VISIBILITY }, COULD_NOT_UPLOAD)
      }
      const chosen = (visibility ?? 'public') as AssetVisibility
      // Resolved before anything is stored, beside the visibility check, so
      // every reason a multipart upload can be refused lives in one place.
      //
      // The canonical id off the resolved document rather than the caller's
      // raw string, and NOT because the raw string would store something
      // different: `Asset.folderId` is a schema-typed `ObjectId` path, so
      // Mongoose casts on the way into the document it is handed to and a
      // shouted hex id lands stored exactly as this one does. What the
      // resolved id buys is that `resolvedFolderId`'s declared
      // `Promise<Types.ObjectId>` is honest, and that the first consumer to
      // put this value somewhere Mongoose does NOT cast — a plain comparison,
      // a `Map` key, a log line — gets the stored spelling rather than the
      // caller's. Today every consumer passes through a typed slot.
      const folderId =
        folder !== undefined
          ? await this.resolvedFolderId(ctx, folder, 'folder', COULD_NOT_UPLOAD)
          : null
      const { assets: settings } = this.config.get()

      // 3. Sniff.
      const mime = await sniffMime(file.path)
      if (mime === null)
        throw new FieldValidationException({ file: NOT_RECOGNISED }, COULD_NOT_UPLOAD)
      if (!settings.mimeAllowlist.includes(mime)) {
        throw new FieldValidationException({ file: notAllowed(mime) }, COULD_NOT_UPLOAD)
      }
      if (mime === 'image/svg+xml' && scanSvg(await readWholeText(file.path)) !== null) {
        throw new FieldValidationException({ file: UNSAFE_SVG }, COULD_NOT_UPLOAD)
      }

      // 4. Probe, then the strip pass — `sharp` only ever sees what `file-type` called an image.
      let width: number | null = null
      let height: number | null = null
      let animated = false
      let stored = { path: file.path, size: file.size, sha256: file.sha256 }
      if (isProbed(mime)) {
        const probe = await probeImage(file.path)
        if (probe.outcome === 'too-large') {
          throw new FieldValidationException({ file: TOO_MANY_PIXELS }, COULD_NOT_UPLOAD)
        }
        if (probe.outcome === 'unreadable') {
          throw new FieldValidationException({ file: UNREADABLE_IMAGE }, COULD_NOT_UPLOAD)
        }
        ;({ width, height, animated } = probe)
        // Animated ones included: §7.3 names animated GIFs, SVGs and non-images
        // as the three things stored byte for byte, and an animated WebP or
        // AVIF is none of them — skipping the pass kept exactly the metadata
        // the pass exists to remove.
        if (isStrippable(mime)) {
          // `probeImage` only reads a header, which parses on a file whose
          // pixels do not; the strip pass is the first thing to decode, and a
          // truncated or corrupt photo throws out of `sharp` there. That is an
          // everyday upload rather than an attack, and §5.2 step 4 words the
          // answer — so it is caught here rather than reported as `internal`.
          let stripped: string | null
          try {
            stripped = await stripRaster(file.path, mime, animated)
          } catch {
            throw new FieldValidationException({ file: UNREADABLE_IMAGE }, COULD_NOT_UPLOAD)
          }
          // `null` is a pass that could not have kept the frames; the original
          // stands rather than an animation flattened to its first one.
          if (stripped !== null) {
            temps.push(stripped)
            stored = {
              path: stripped,
              size: (await stat(stripped)).size,
              sha256: await sha256Of(stripped),
            }
          }
        }
      }

      // 5. Dedup: the same bytes are the same asset; the caller's alt is ignored.
      const projectId = ctx.project._id
      const existing = await this.assets.findOne({ projectId, sha256: stored.sha256 }).exec()
      if (existing) return this.existingOrMismatch(ctx, existing, visibility)

      // 6. Quota, reserved atomically (§5.2 step 6). A row written before the
      // counter existed has no field yet, and counts as nought used — but it
      // still has to carry the same test, or the very rows the arm is there
      // for would be the ones that reserve any size at all and go a whole
      // upload over a quota that may be smaller than it.
      const quota = settings.projectQuotaBytes
      if (quota > 0) {
        const legacy = stored.size <= quota ? [{ assetBytes: { $exists: false } }] : []
        const reserved = await this.projects
          .findOneAndUpdate(
            {
              _id: projectId,
              $or: [{ assetBytes: { $lte: quota - stored.size } }, ...legacy],
            },
            { $inc: { assetBytes: stored.size } },
          )
          .exec()
        if (!reserved) {
          const now = await this.projects
            .findById(projectId)
            .select({ assetBytes: 1 })
            .lean<{ assetBytes?: number }>()
            .exec()
          throw new QuotaExceededException(now?.assetBytes ?? 0, quota)
        }
      } else {
        await this.projects
          .updateOne({ _id: projectId }, { $inc: { assetBytes: stored.size } })
          .exec()
      }

      // 7. Store, then record. Anything that fails from here reverses the reservation.
      const id = newAssetId()
      const key = originalKey(projectId.toString(), id)
      try {
        await this.put(key, { path: stored.path, size: stored.size, mime })
        const name = normaliseAssetName(file.filename, mime)
        const created = await this.inSession(async (session) => {
          const [row] = await this.assets.create(
            [
              {
                _id: id,
                projectId,
                name,
                // The same string, kept apart from the moment it is written:
                // `name` is editable and this is not, and it is this one that
                // delivery puts in `Content-Disposition` (§6.1).
                filename: name,
                mime,
                size: stored.size,
                sha256: stored.sha256,
                width,
                height,
                animated,
                alt: alt ?? null,
                visibility: chosen,
                folderId,
                storageKey: key,
                createdBy: actorRef(ctx.actor),
              },
            ],
            { session },
          )
          // A dedup hit above answered before this point, so this is only ever
          // a new record (§4.2).
          await this.outbox.enqueue(session, {
            projectId,
            envId: null,
            type: 'asset.created',
            occurredAt: row.createdAt,
            data: { asset: { id: row._id, mime: row.mime, size: row.size } },
          })
          return row
        })
        this.outbox.wake()
        return { view: this.view(ctx, created), created: true }
      } catch (err) {
        await this.projects
          .updateOne({ _id: projectId }, { $inc: { assetBytes: -stored.size } })
          .exec()
        await this.store
          .deletePrefix(assetPrefix(projectId.toString(), id))
          .catch((reason: unknown) => this.report(key, reason))
        // The other uploader won the race on `(projectId, sha256)`: theirs is the answer.
        if (isDuplicateKeyOn(err, 'sha256')) {
          const winner = await this.assets.findOne({ projectId, sha256: stored.sha256 }).exec()
          if (winner) return this.existingOrMismatch(ctx, winner, visibility)
        }
        throw err
      }
    } finally {
      await Promise.all(temps.map((t) => rm(t, { force: true })))
    }
  }

  /**
   * The dedup's one exception: bytes already here with the *other* visibility,
   * when the upload said which it wanted. An upload that sent no part
   * expressed no preference and takes the existing file as it is.
   */
  private existingOrMismatch(
    ctx: AssetContext,
    existing: AssetDocument,
    requested: string | undefined,
  ): { view: AssetView; created: false } {
    const view = this.view(ctx, existing)
    // The cast is honest: `upload` refused anything outside `ASSET_VISIBILITIES`
    // before a byte was read.
    if (requested !== undefined && requested !== existing.visibility) {
      throw new VisibilityMismatchException(requested as AssetVisibility, view)
    }
    return { view, created: false }
  }

  async list(ctx: AssetContext, query: ListAssetsQuery): Promise<AssetPage> {
    const projectId = ctx.project._id
    const clauses: Record<string, unknown>[] = [{ projectId }]
    if (query.q) clauses.push({ name: { $regex: escapeRegExp(query.q), $options: 'i' } })
    if (query.mime.length > 0) {
      // A family is a prefix match on the type; a full type is an equality. OR-ed, as the picker hands them over.
      clauses.push({
        $or: query.mime.map((m) =>
          m.endsWith('/*') ? { mime: { $regex: `^${escapeRegExp(m.slice(0, -1))}` } } : { mime: m },
        ),
      })
    }
    // A row written before the field existed has no value and is public, so
    // the public filter has to take those too — otherwise the very rows the
    // default exists for are the ones it leaves out.
    if (query.visibility === 'private') clauses.push({ visibility: 'private' })
    if (query.visibility === 'public') {
      clauses.push({ $or: [{ visibility: 'public' }, { visibility: { $exists: false } }] })
    }
    // A row written before this field existed has no value and IS at the root,
    // and `{ folderId: null }` already takes it: in MongoDB an equality to
    // `null` matches a missing field as well as a stored one. Null is the one
    // case that does NOT need the `$exists` arm the visibility filter two
    // clauses above carries — `visibility: 'public'` is a real value, so a row
    // without the field genuinely does not match it and that `$or` is
    // load-bearing. §6 prescribed the `$or` here too in its first draft and
    // has since been amended to this: the two select exactly the same rows,
    // and a plain equality can serve as the second prefix key of
    // `{projectId, folderId, createdAt, _id}` for the sorted scan, which an
    // `$or` cannot.
    if (query.folder === 'root') {
      clauses.push({ folderId: null })
    } else if (query.folder !== null) {
      clauses.push({
        folderId: await this.resolvedFolderId(ctx, query.folder, 'folder', COULD_NOT_LIST),
      })
    }
    if (query.cursor) {
      const { createdAt, id } = query.cursor
      clauses.push({ $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }] })
    }
    const filter = { $and: clauses }
    const rows = await this.assets
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(query.limit + 1)
      .exec()
    const page = rows.slice(0, query.limit)
    const last = page.at(-1)
    const project = await this.projects
      .findById(projectId)
      .select({ assetBytes: 1 })
      .lean<{ assetBytes?: number }>()
      .exec()
    const quota = this.config.get().assets.projectQuotaBytes
    return {
      items: page.map((row) => this.view(ctx, row)),
      nextCursor:
        rows.length > query.limit && last
          ? encodeAssetCursor({ createdAt: last.createdAt, id: last._id })
          : null,
      usage: { bytes: project?.assetBytes ?? 0, quotaBytes: quota > 0 ? quota : null },
    }
  }

  /**
   * The canonical id of a folder named on an upload's `folder` part or a
   * listing's `folder` query parameter, or a field-validation 422 for one
   * that is malformed or unknown — never the bare 404 `assertExists` throws,
   * and never the raw request string.
   *
   * Two different reasons, only one of which is about matching. A
   * `new Types.ObjectId(...)` on an unresolved string would 500 on a
   * malformed id, which is what the malformed-id test pins. The raw string
   * would NOT, however, silently match nothing: `Asset.folderId` is a
   * schema-typed `ObjectId` path, so Mongoose casts it on document
   * construction, on assignment and in the query filter at `.exec()` — a
   * shouted hex id resolves the same rows and stores the same value.
   * Returning `found._id` is what makes this function's declared
   * `Promise<Types.ObjectId>` true, and what keeps it correct for the first
   * caller that puts the value somewhere no schema casts it. Every caller
   * today passes through a typed slot.
   *
   * (`AssetFoldersService.patch` is the case where the spelling genuinely
   * does decide the answer: there the id is compared with `===` and used as a
   * `Map` key, in plain JavaScript, where nothing casts.)
   */
  private async resolvedFolderId(
    ctx: AssetContext,
    id: string,
    field: 'folder' | 'folderId',
    couldNotMessage: typeof COULD_NOT_LIST | typeof COULD_NOT_SAVE | typeof COULD_NOT_UPLOAD,
  ): Promise<Types.ObjectId> {
    try {
      const found = await this.folders.assertExists(ctx.project._id, id)
      return found._id
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new FieldValidationException({ [field]: NO_SUCH_FOLDER }, couldNotMessage)
      }
      throw err
    }
  }

  /** The row, or a 404 that says nothing about whether the id exists elsewhere. */
  async rowOf(ctx: AssetContext, id: string): Promise<AssetDocument> {
    const found = isAssetId(id)
      ? await this.assets.findOne({ _id: id, projectId: ctx.project._id }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_ASSET)
    return found
  }

  async byId(ctx: AssetContext, id: string): Promise<AssetView> {
    return this.view(ctx, await this.rowOf(ctx, id))
  }

  /**
   * One row by id, within one project, with no actor and no context.
   *
   * `rowOf` without the `AssetContext`: the public bytes route has a project
   * slug and an id and nothing else — no session, no key, no membership — so it
   * cannot build one, and `null` rather than a throw because the answer it owes
   * a caller is a 404 with headers of its own.
   */
  async byIdInProject(
    projectId: Types.ObjectId | string,
    id: string,
  ): Promise<AssetDocument | null> {
    if (!isAssetId(id)) return null
    return this.assets.findOne({ _id: id, projectId: new Types.ObjectId(projectId) }).exec()
  }

  /** The rows of `ids` in one project, in one query — what delivery inlines from. */
  async byIds(projectId: Types.ObjectId | string, ids: string[]): Promise<AssetDocument[]> {
    if (ids.length === 0) return []
    return this.assets.find({ projectId: new Types.ObjectId(projectId), _id: { $in: ids } }).exec()
  }

  async patch(ctx: AssetContext, id: string, input: PatchAssetInput): Promise<AssetView> {
    const asset = await this.rowOf(ctx, id)
    /** Which of the three fields §4.2 names actually moved. */
    const changed: ('name' | 'alt' | 'visibility')[] = []
    if (input.name !== undefined) {
      // Normalised *first*, then refused when nothing is left: `upload.png` is
      // a fallback for a filename the client never sent, not for a form
      // somebody filled in. Asking the raw input whether it was empty is a
      // different question — `a/` is not empty and normalises to nothing, and
      // used to be accepted and stored as `upload.png`.
      const name = normalisedNameOrNull(input.name)
      if (name === null) {
        throw new FieldValidationException({ name: 'Enter a name.' }, COULD_NOT_SAVE)
      }
      if (name !== asset.name) changed.push('name')
      asset.name = name
    }
    if (input.alt !== undefined) {
      if (input.alt !== asset.alt) changed.push('alt')
      asset.alt = input.alt
    }
    if (input.visibility !== undefined) {
      if (input.visibility !== asset.visibility) changed.push('visibility')
      asset.visibility = input.visibility
    }
    if (input.folderId !== undefined) {
      asset.folderId =
        input.folderId === null
          ? null
          : await this.resolvedFolderId(ctx, input.folderId, 'folderId', COULD_NOT_SAVE)
    }
    // What this PATCH is about to write, captured before the first attempt:
    // `withTransaction` may run the callback again, and a `save()` whose
    // transaction aborted has already cleared the document's modified paths —
    // so a second attempt would write nothing and still insert the row.
    const touched = asset.modifiedPaths()
    await this.inSession(async (session) => {
      for (const path of touched) asset.markModified(path)
      await asset.save({ session })
      // Only when something moved: a PATCH that re-sent the same alt is not a
      // change anybody has to react to.
      if (changed.length > 0) {
        await this.outbox.enqueue(session, {
          projectId: ctx.project._id,
          envId: null,
          type: 'asset.updated',
          occurredAt: new Date(),
          data: { asset: { id: asset._id }, changed },
        })
      }
    })
    if (changed.length > 0) this.outbox.wake()
    // Only for a field a reader can see. What delivery inlines carries the
    // name, the visibility, and this file's `alt` wherever a use of it did not
    // give one of its own — and deliberately not `folderId` (§5: folders are an
    // authoring concept), so a move re-resolves to a byte-identical payload — and
    // announcing it would purge every referring document's delivery cache
    // entry for nothing, which is exactly what §7 says a folder cannot do. A
    // patch carrying a folder *and* one of these still announces.
    const seenByReaders =
      input.name !== undefined || input.alt !== undefined || input.visibility !== undefined
    if (seenByReaders) await this.announce(ctx, asset._id)
    return this.view(ctx, asset)
  }

  /**
   * Removes the row, its bytes and the space it was using.
   *
   * **The bytes first**, which is the one ordering decision here: a row without
   * bytes is a 404 the next request notices and a delete that can simply be
   * retried, while bytes without a row are an orphan nothing will ever find or
   * free. A storage failure therefore leaves the asset exactly as it was.
   *
   * **The two Mongo writes are one transaction**, because they are one fact:
   * the row going and the project's usage coming down. Apart, a failure between
   * them left a project permanently billed for an asset it no longer has, with
   * no route that could notice or repair it — the usage is only ever adjusted
   * by the write that caused it.
   *
   * **The guard is still a guard and not an invariant**, and this is the bound
   * worth stating rather than hiding: `assertUnused` reads `assets[]` across
   * every environment, and a document write that starts naming this asset
   * between that read and the commit conflicts with nothing here — two stores
   * and no two-phase commit. It is the same bounded race §4.3 records for
   * `refs[]`, and closing it would need a lock across the pair. What makes it
   * survivable is the second layer downstream: delivery answers such a pointer
   * `null` with `_meta.assets: [{ …, "missing": true }]` and the bytes route
   * answers 404, so the outcome is lost data and never a wrong answer.
   */
  async remove(ctx: AssetContext, id: string): Promise<void> {
    const asset = await this.rowOf(ctx, id)
    await this.assertUnused(ctx, asset._id)
    // The bytes first: a row without bytes is a 404 the next request notices, while bytes without a row are an orphan nothing finds.
    try {
      await this.store.deletePrefix(assetPrefix(ctx.project._id.toString(), asset._id))
    } catch (err) {
      this.report(asset.storageKey, err)
      throw new StorageUnavailableException()
    }
    const session = await this.connection.startSession()
    try {
      // `withTransaction` rather than a manual start/commit: it also retries
      // the whole callback on the transient errors a replica set can raise
      // mid-election, which a hand-rolled version silently would not.
      await session.withTransaction(async () => {
        await this.assets.deleteOne({ _id: asset._id }).session(session).exec()
        await this.projects
          .updateOne({ _id: ctx.project._id }, { $inc: { assetBytes: -asset.size } })
          .session(session)
          .exec()
        // After the last write of the transaction (§5).
        await this.outbox.enqueue(session, {
          projectId: ctx.project._id,
          envId: null,
          type: 'asset.deleted',
          occurredAt: new Date(),
          data: { asset: { id: asset._id } },
        })
      })
    } finally {
      await session.endSession()
    }
    this.outbox.wake()
    await this.announce(ctx, asset._id)
  }

  /**
   * One transaction around a metadata write and its webhook row (§4.2). The
   * design ran these one statement at a time; the outbox is why they gain a
   * session, and `withTransaction` retries what a replica set raises.
   */
  private async inSession<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.connection.startSession()
    try {
      let result: T | undefined
      await session.withTransaction(async () => {
        result = await work(session)
      })
      return result as T
    } finally {
      await session.endSession()
    }
  }

  /** Every live document in every environment whose current version names the asset, at most 50, by env then key. */
  private async assertUnused(ctx: AssetContext, id: string): Promise<void> {
    const rows = await this.documents
      .find({ projectId: ctx.project._id, assets: id, deletedAt: null })
      .select({ envId: 1, key: 1, locale: 1 })
      .lean<{ envId: Types.ObjectId; key: string; locale: string }[]>()
      .exec()
    if (rows.length === 0) return
    const envs = await this.envKeys(
      ctx,
      rows.map((row) => row.envId),
    )
    const usedBy: AssetReferrer[] = rows
      .map((row) => ({
        env: envs.get(String(row.envId)) ?? String(row.envId),
        key: row.key,
        locale: row.locale,
      }))
      .sort(
        (a, b) =>
          a.env.localeCompare(b.env) ||
          a.key.localeCompare(b.key) ||
          a.locale.localeCompare(b.locale),
      )
      .slice(0, MAX_USED_BY)
    throw new AssetInUseException(usedBy)
  }

  async references(ctx: AssetContext, id: string): Promise<AssetReferencesView> {
    await this.rowOf(ctx, id)
    const rows = await this.documents
      .find({ projectId: ctx.project._id, assets: id, deletedAt: null })
      .select({ envId: 1, key: 1, locale: 1, type: 1, currentVersionId: 1 })
      .limit(MAX_REFERENCES)
      .lean<
        {
          envId: Types.ObjectId
          key: string
          locale: string
          type: string
          currentVersionId?: Types.ObjectId | null
        }[]
      >()
      .exec()
    const envs = await this.envKeys(
      ctx,
      rows.map((row) => row.envId),
    )
    const versionIds = rows.map((r) => r.currentVersionId).filter((v): v is Types.ObjectId => !!v)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ content: 1 })
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentOf = new Map(versions.map((v) => [String(v._id), v.content]))
    const matcher = this.urls.matcherFor(ctx.project.slug, ctx.project.previousSlugs)
    const usedBy: AssetReferencesView['usedBy'] = []
    for (const row of rows) {
      const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
      // The row is already known to name this asset — `documents.assets` is
      // what the `find` matched — so this walk only re-derives *where*, and a
      // string body's answer is the body itself.
      const found = MARKDOWN_TYPES.has(row.type)
        ? collectMarkdownAssetReferences(content, matcher)
        : collectAssetReferences(content)
      for (const reference of found) {
        if (reference.id !== id) continue
        usedBy.push({
          env: envs.get(String(row.envId)) ?? String(row.envId),
          key: row.key,
          locale: row.locale,
          path: reference.path,
        })
      }
    }
    usedBy.sort(
      (a, b) =>
        a.env.localeCompare(b.env) ||
        a.key.localeCompare(b.key) ||
        a.locale.localeCompare(b.locale) ||
        a.path.localeCompare(b.path),
    )
    return { usedBy: usedBy.slice(0, MAX_REFERENCES) }
  }

  private async envKeys(ctx: AssetContext, ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.environments
      .find({
        projectId: ctx.project._id,
        _id: { $in: [...new Set(ids.map(String))].map((id) => new Types.ObjectId(id)) },
      })
      .select({ key: 1 })
      .lean<{ _id: Types.ObjectId; key: string }[]>()
      .exec()
    return new Map(rows.map((row) => [String(row._id), row.key]))
  }

  private async put(
    key: string,
    file: { path: string; size: number; mime: string },
  ): Promise<void> {
    try {
      await this.store.put(key, file)
    } catch (err) {
      this.report(key, err)
      throw new StorageUnavailableException()
    }
  }

  private report(key: string, err: unknown): void {
    this.logger.error(
      `Asset store failed on ${key}: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  /** After the write, awaited, as every other post-commit announcement is. */
  private async announce(ctx: AssetContext, assetId: string): Promise<void> {
    const event: AssetChangedEvent = { projectId: ctx.project._id.toString(), assetId }
    await this.events.emitAsync(ASSET_CHANGED, event)
  }
}
