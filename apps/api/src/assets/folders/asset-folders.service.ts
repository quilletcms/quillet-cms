import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { actorRef } from '../../auth/actor'
import { FieldValidationException } from '../../common/errors/field-error'
import { isDuplicateKeyOn } from '../../db/duplicate-key'
import type { AssetContext } from '../assets.service'
import { Asset, type AssetDocument } from '../schemas/asset.schema'
import { folderNameProblem, MAX_FOLDER_DEPTH, normaliseFolderName } from './folder-name'
import {
  COULD_NOT_CREATE_FOLDER,
  COULD_NOT_SAVE_FOLDER,
  COULD_NOT_UNDO_DELETE,
  COULD_NOT_UNDO_MOVE,
  DUPLICATE_NAME,
  NO_SUCH_FOLDER,
  NOT_EMPTY,
  TOO_DEEP,
  WOULD_CYCLE,
  type CreateFolderInput,
  type PatchFolderInput,
} from './inputs'
import { AssetFolder, type AssetFolderDocument } from './schemas/asset-folder.schema'
import { ancestorsOf, depthOf, heightOf, type FolderNode } from './tree'
import { toFolderView, type FolderList, type FolderView } from './views'

/**
 * The 409 a delete answers when the folder is not empty, with the counts the
 * dashboard shows instead of a bare "not empty" — "empty it first" means
 * nothing until you know what is still inside.
 *
 * A function rather than two copies of the literal because `remove` raises it
 * from two places, before the delete and after it, and the two have to be the
 * same refusal: a caller cannot tell which check caught it, and should not
 * have to.
 */
function notEmpty(contains: { files: number; folders: number }): ConflictException {
  return new ConflictException({ error: 'in_use', message: NOT_EMPTY, contains })
}

@Injectable()
export class AssetFoldersService {
  constructor(
    @InjectModel(AssetFolder.name) private readonly folders: Model<AssetFolderDocument>,
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
  ) {}

  /**
   * Every folder of the project, as the maps the tree helpers take.
   *
   * One read per call rather than one per question: a create checks a depth, a
   * move checks a depth, a height and an ancestry, and each of those is a
   * question about the whole tree. Loading it once is both fewer round trips
   * and the only way the rules see one consistent picture.
   */
  private async treeOf(projectId: Types.ObjectId) {
    const rows = await this.folders
      .find({ projectId })
      .select({ name: 1, parentId: 1 })
      .lean()
      .exec()
    const nodes: FolderNode[] = rows.map((r) => ({
      id: String(r._id),
      parentId: r.parentId === null ? null : String(r.parentId),
    }))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const byParent = new Map<string | null, FolderNode[]>()
    for (const n of nodes) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n])
    return { byId, byParent }
  }

  async list(ctx: AssetContext): Promise<FolderList> {
    const rows = await this.folders.find({ projectId: ctx.project._id }).sort({ name: 1 }).exec()
    return { items: rows.map(toFolderView) }
  }

  /**
   * A folder of *this* project, or a 404 that says nothing about whether the
   * id exists elsewhere. A malformed id is the same 404, not a 500 out of
   * `ObjectId` construction — `Types.ObjectId.isValid` guards it the same way
   * `EnvironmentsService.byKey` guards a project id.
   */
  async assertExists(projectId: Types.ObjectId, id: string): Promise<AssetFolderDocument> {
    const found = Types.ObjectId.isValid(id)
      ? await this.folders.findOne({ _id: id, projectId }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_FOLDER)
    return found
  }

  async create(ctx: AssetContext, input: CreateFolderInput): Promise<FolderView> {
    // `normaliseFolderName` only answers whether a name survives cleaning;
    // `folderNameProblem` re-asks the same shared check for *which* of the
    // three rules refused it, so the caller is told the rule rather than one
    // generic sentence covering all of them. A slash is the case worth
    // spelling out, because cleaning does not remove one — `'/'` cleans to
    // `'/'`, and `'  /  '` to `'/'`, neither of them empty. The slash rule is
    // therefore not a kinder message for a name that would have been refused
    // anyway; without it `'/'` would be a perfectly acceptable folder name.
    const name = normaliseFolderName(input.name)
    if (name === null) {
      throw new FieldValidationException(
        { name: folderNameProblem(input.name) },
        COULD_NOT_CREATE_FOLDER,
      )
    }

    const requestedParentId = input.parentId ?? null
    const projectId = ctx.project._id
    const parent =
      requestedParentId !== null ? await this.assertExists(projectId, requestedParentId) : null

    const { byId } = await this.treeOf(projectId)
    if (parent && depthOf(String(parent._id), byId) >= MAX_FOLDER_DEPTH) {
      throw new FieldValidationException({ parentId: TOO_DEEP }, COULD_NOT_CREATE_FOLDER)
    }

    // Pre-checked so the caller gets a field message; the unique index below
    // is the backstop for the race between this read and the write.
    const sibling = await this.folders
      .findOne({ projectId, parentId: parent?._id ?? null, name })
      .exec()
    if (sibling) {
      throw new FieldValidationException({ name: DUPLICATE_NAME }, COULD_NOT_CREATE_FOLDER)
    }

    try {
      const created = await this.folders.create({
        projectId,
        name,
        parentId: parent?._id ?? null,
        createdBy: actorRef(ctx.actor),
      })
      return toFolderView(created)
    } catch (err) {
      // The other writer won the race on `(projectId, parentId, name)`: same
      // sentence either way, whether caught here or by the pre-check above.
      if (isDuplicateKeyOn(err, 'name')) {
        throw new FieldValidationException({ name: DUPLICATE_NAME }, COULD_NOT_CREATE_FOLDER)
      }
      throw err
    }
  }

  async patch(ctx: AssetContext, id: string, input: PatchFolderInput): Promise<FolderView> {
    const projectId = ctx.project._id
    const folder = await this.assertExists(projectId, id)
    const folderId = String(folder._id)
    // Both halves of what a write below may have to put back. `patch` assigns
    // the name and the parent together, so anything that undoes the write has
    // to restore the pair — see the post-write guard at the end.
    const originalParentId = folder.parentId
    const originalName = folder.name
    const { byId, byParent } = await this.treeOf(projectId)

    // The parent this folder will have once this call completes: the given
    // one, or the one it already has. A rename checks siblings against this,
    // not the current parent — a move and a rename in one request can each
    // pass a check the combined result fails.
    let afterParentId = folder.parentId === null ? null : String(folder.parentId)
    let newParent: AssetFolderDocument | null = null

    if (input.parentId !== undefined) {
      const requested = input.parentId
      if (requested === null) {
        afterParentId = null
      } else {
        newParent = await this.assertExists(projectId, requested)
        // The canonical id the document was resolved to, not the raw request
        // string: Mongoose accepts an ObjectId hex string in either case, so
        // a caller can name an existing id spelled differently from how it
        // is stored. Every comparison below — against `folderId` and against
        // the `byId`/`byParent` map keys, which are always `String(doc._id)`
        // — has to agree with that spelling, or a same-id comparison in a
        // different case silently misses and the cycle guard never fires.
        afterParentId = String(newParent._id)
        if (afterParentId === folderId || ancestorsOf(afterParentId, byId).includes(folderId)) {
          throw new FieldValidationException({ parentId: WOULD_CYCLE }, COULD_NOT_SAVE_FOLDER)
        }
        if (depthOf(afterParentId, byId) + heightOf(folderId, byParent) > MAX_FOLDER_DEPTH) {
          throw new FieldValidationException({ parentId: TOO_DEEP }, COULD_NOT_SAVE_FOLDER)
        }
      }
    }

    let name = folder.name
    if (input.name !== undefined) {
      const normalised = normaliseFolderName(input.name)
      if (normalised === null) {
        throw new FieldValidationException(
          { name: folderNameProblem(input.name) },
          COULD_NOT_SAVE_FOLDER,
        )
      }
      name = normalised
    }

    const afterParentObjectId: Types.ObjectId | null =
      afterParentId === null ? null : (newParent?._id ?? new Types.ObjectId(afterParentId))

    if (input.name !== undefined || input.parentId !== undefined) {
      const sibling = await this.folders
        .findOne({
          projectId,
          parentId: afterParentObjectId,
          name,
          _id: { $ne: folder._id },
        })
        .exec()
      if (sibling) {
        throw new FieldValidationException({ name: DUPLICATE_NAME }, COULD_NOT_SAVE_FOLDER)
      }
    }

    folder.name = name
    folder.parentId = afterParentObjectId
    try {
      await folder.save()
    } catch (err) {
      if (isDuplicateKeyOn(err, 'name')) {
        throw new FieldValidationException({ name: DUPLICATE_NAME }, COULD_NOT_SAVE_FOLDER)
      }
      throw err
    }

    // Both checks above read the tree before this write commits, so two
    // concurrent moves can each pass them and break the rule together: one
    // landing each folder under the other makes a cycle, and one moving a
    // subtree under a folder another move has just pushed down makes a chain
    // deeper than the cap. Neither has an index to catch it the way a
    // duplicate name does, so both are caught by re-reading after the write,
    // in one pass. Only a move to a real parent can do either, so a rename
    // alone or a move to the root skips the whole block.
    if (input.parentId !== undefined && afterParentId !== null) {
      const after = await this.treeOf(projectId)
      // The cycle first, and the depth only if there is none. `depthOf` and
      // `heightOf` are both bounded walks, so on a tree with a cycle in it
      // they return a number rather than hanging — but it is a number about
      // nothing, and "too deep" would be the wrong thing to tell a caller
      // whose real problem is that the tree has a loop in it.
      const cycled = ancestorsOf(folderId, after.byId).includes(folderId)
      const tooDeep =
        !cycled &&
        depthOf(afterParentId, after.byId) + heightOf(folderId, after.byParent) > MAX_FOLDER_DEPTH
      if (cycled || tooDeep) {
        // Both fields, not just the parent: the write above assigned the name
        // too, and a refusal that left the folder renamed would be telling the
        // caller the call was rejected while half of it stuck.
        folder.parentId = originalParentId
        folder.name = originalName
        try {
          await folder.save()
        } catch {
          // The restore is to a name and parent this folder held moments ago,
          // so the unique index accepted them once. Reaching here means a
          // third request took that pair in between. The bad tree is still
          // committed and this process cannot undo it, so fail loudly rather
          // than reporting the tidy refusal below.
          throw new InternalServerErrorException(COULD_NOT_UNDO_MOVE)
        }
        throw new FieldValidationException(
          { parentId: cycled ? WOULD_CYCLE : TOO_DEEP },
          COULD_NOT_SAVE_FOLDER,
        )
      }
    }

    return toFolderView(folder)
  }

  /**
   * What a folder holds, in the two kinds a delete has to refuse over.
   *
   * One helper rather than the pair written twice, because `remove` asks this
   * question before the delete and again after it, and the two askings have to
   * be the same question — a post-write check that counted something slightly
   * different from the pre-write one would be comparing two numbers that were
   * never about the same thing.
   */
  private async contentsOf(projectId: Types.ObjectId, folderId: Types.ObjectId) {
    const [files, folders] = await Promise.all([
      this.assets.countDocuments({ projectId, folderId }).exec(),
      this.folders.countDocuments({ projectId, parentId: folderId }).exec(),
    ])
    return { files, folders }
  }

  /**
   * Deletes an empty folder. Never recurses: asset deletion is permanent and
   * frees quota, so a recursive folder delete would be the one call in this
   * API able to destroy a campaign's images in a click.
   *
   * Checked, deleted, then checked again — the same shape the cycle guard in
   * `patch` uses, and for the same reason. The emptiness check reads before
   * the delete commits, so a folder created or a file moved *under* this one
   * in between survives a delete that was told the place was empty, holding a
   * `parentId`/`folderId` that names a row which no longer exists.
   *
   * For an asset that is recoverable: it still appears under "All files" and
   * the sheet can re-file it. For a folder it is not. Every screen computes a
   * folder's children as `parentId === <some folder on screen>`, and no folder
   * on screen has the deleted id — so the orphan and its whole subtree are
   * unreachable, unrenamable and undeletable, while still occupying a
   * sibling-name slot under the unique index.
   *
   * A transaction would not close this. The delete touches one document and
   * the competing write touches a different one, so there is no write conflict
   * for MongoDB to abort on: both commit, and the orphan is the same orphan.
   * Re-reading after the write is what actually sees it.
   *
   * The second read narrows the window rather than closing it: a child landing
   * after *it* orphans just the same. The guard is still a guard and not an
   * invariant — the same bound `AssetsService.remove` records for its own
   * race — but the window is now a single round trip wide instead of spanning
   * the count, and anything that lands inside it is undone by the re-insert.
   */
  async remove(ctx: AssetContext, id: string): Promise<void> {
    const projectId = ctx.project._id
    const folder = await this.assertExists(projectId, id)
    const before = await this.contentsOf(projectId, folder._id)
    if (before.files > 0 || before.folders > 0) throw notEmpty(before)

    await this.folders.deleteOne({ _id: folder._id }).exec()

    const after = await this.contentsOf(projectId, folder._id)
    if (after.files > 0 || after.folders > 0) {
      // The same document back, not a new folder that looks like it: the
      // children pointing at this id have to find the row they name, and a
      // fresh `_id` would leave them orphaned exactly as the delete did.
      // `timestamps: false` so putting a row back is not recorded as editing
      // it — this folder was not touched, it was restored.
      try {
        await this.folders.create(
          [
            {
              _id: folder._id,
              projectId: folder.projectId,
              name: folder.name,
              parentId: folder.parentId,
              createdBy: folder.createdBy,
              createdAt: folder.createdAt,
              updatedAt: folder.updatedAt,
            },
          ],
          { timestamps: false },
        )
      } catch {
        // The folder held this name under this parent moments ago, so the
        // unique index accepted it once; reaching here means a third request
        // took the pair in between. The delete is committed and this process
        // cannot undo it, so fail loudly rather than reporting the tidy
        // refusal below as though nothing had been lost.
        throw new InternalServerErrorException(COULD_NOT_UNDO_DELETE)
      }
      throw notEmpty(after)
    }
  }
}
