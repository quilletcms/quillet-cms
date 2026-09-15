import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { actorRef } from '../../auth/actor'
import { FieldValidationException } from '../../common/errors/field-error'
import { isDuplicateKeyOn } from '../../db/duplicate-key'
import type { AssetContext } from '../assets.service'
import { Asset, type AssetDocument } from '../schemas/asset.schema'
import { MAX_FOLDER_DEPTH, NAME_HAS_SLASH, NAME_REQUIRED, normaliseFolderName } from './folder-name'
import {
  COULD_NOT_CREATE_FOLDER,
  COULD_NOT_SAVE_FOLDER,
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

/** The field message for a raw name, checked in the order that names the rule actually hit. */
function nameMessage(raw: string): string {
  return raw.includes('/') || raw.includes('\\') ? NAME_HAS_SLASH : NAME_REQUIRED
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
    // The slash is checked before asking `normaliseFolderName` at all, so the
    // message names the rule actually hit rather than the generic "empty"
    // one a slash-only name also collapses to.
    const name = normaliseFolderName(input.name)
    if (name === null) {
      throw new FieldValidationException({ name: nameMessage(input.name) }, COULD_NOT_CREATE_FOLDER)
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
    const { byId, byParent } = await this.treeOf(projectId)

    // The parent this folder will have once this call completes: the given
    // one, or the one it already has. A rename checks siblings against this,
    // not the current parent — a move and a rename in one request can each
    // pass a check the combined result fails.
    let afterParentId = folder.parentId === null ? null : String(folder.parentId)
    let newParent: AssetFolderDocument | null = null

    if (input.parentId !== undefined) {
      afterParentId = input.parentId
      if (afterParentId !== null) {
        newParent = await this.assertExists(projectId, afterParentId)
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
        throw new FieldValidationException({ name: nameMessage(input.name) }, COULD_NOT_SAVE_FOLDER)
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
    return toFolderView(folder)
  }

  /**
   * Deletes an empty folder. Never recurses: asset deletion is permanent and
   * frees quota, so a recursive folder delete would be the one call in this
   * API able to destroy a campaign's images in a click.
   */
  async remove(ctx: AssetContext, id: string): Promise<void> {
    const projectId = ctx.project._id
    const folder = await this.assertExists(projectId, id)
    const [files, folders] = await Promise.all([
      this.assets.countDocuments({ projectId, folderId: folder._id }).exec(),
      this.folders.countDocuments({ projectId, parentId: folder._id }).exec(),
    ])
    if (files > 0 || folders > 0) {
      throw new ConflictException({
        error: 'in_use',
        message: NOT_EMPTY,
        contains: { files, folders },
      })
    }
    await this.folders.deleteOne({ _id: folder._id }).exec()
  }
}
