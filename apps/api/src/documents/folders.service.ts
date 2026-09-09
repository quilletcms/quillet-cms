import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { parseFolderSettings, type FolderSettings } from './folder-settings'
import { INDEX_SEGMENT, ancestorFolders } from './key.util'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'

/** An id as it arrives from a guard (string) or from a loaded row. */
export type IdLike = string | Types.ObjectId

/**
 * Folder settings with the two the rest of the system may never see absent.
 *
 * `searchable` and `syncSource` are decisions every write and every index pass
 * has to make, so they are resolved here once rather than defaulted again at
 * each call site — where the two copies would eventually disagree.
 */
export type EffectiveFolderSettings = Required<Pick<FolderSettings, 'searchable' | 'syncSource'>> &
  FolderSettings

/** What a folder gets when no `_index` above it says otherwise. */
const DEFAULTS: EffectiveFolderSettings = { searchable: true, syncSource: 'any' }

@Injectable()
export class FoldersService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
  ) {}

  /**
   * The settings a document at `key` inherits, field by field.
   *
   * Each field is taken from the *deepest* ancestor `_index` that defines it,
   * so `docs/_index` setting `defaultType` and `docs/internal/_index` setting
   * only `searchable` leaves a document under `docs/internal/` with both.
   *
   * `defaultLocale` is the project's default, never the request's: folder
   * policy is a property of the folder, not of a translation. A German editor
   * writing a German page must be bound by the same `syncSource` as everyone
   * else, and a `de` `_index` must not be able to quietly relax it.
   *
   * The settings come from the `_index`'s *current* version rather than its
   * published one, so saving `syncSource: "dashboard"` takes effect at once
   * instead of only after someone remembers to publish the folder's metadata.
   *
   * Two queries regardless of depth — the ancestors are fetched in one `$in`,
   * their versions in a second — because this runs on the write path of every
   * single document.
   */
  async effectiveSettings(
    projectId: IdLike,
    envId: IdLike,
    key: string,
    defaultLocale: string,
  ): Promise<EffectiveFolderSettings> {
    const folders = ancestorFolders(key)

    const indexes = await this.documents
      .find({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key: { $in: folders.map((folder) => folder + INDEX_SEGMENT) },
        locale: defaultLocale,
        deletedAt: null,
      })
      .select({ key: 1, currentVersionId: 1 })
      .lean()
      .exec()

    // An `_index` that has never been written past its creation has no current
    // version; it configures nothing rather than being an error.
    const versionIds = indexes
      .map((doc) => doc.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)

    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ content: 1 })
          .lean()
          .exec()
      : []
    const contentByVersion = new Map(versions.map((v) => [String(v._id), v.content]))

    const settingsByKey = new Map<string, FolderSettings>()
    for (const doc of indexes) {
      const content = doc.currentVersionId
        ? contentByVersion.get(String(doc.currentVersionId))
        : undefined
      // A missing version, or content that is not an object at all (someone
      // saved a Markdown `_index`), is skipped rather than thrown on: malformed
      // folder metadata must never make the documents beneath it unreadable.
      if (content === undefined) continue
      settingsByKey.set(doc.key, parseFolderSettings(content))
    }

    // Outermost first, so each folder overwrites only the fields it names and
    // the deepest one to name a field is the one that wins it.
    const resolved: EffectiveFolderSettings = { ...DEFAULTS }
    for (const folder of folders) {
      const settings = settingsByKey.get(folder + INDEX_SEGMENT)
      if (settings) Object.assign(resolved, settings)
    }
    return resolved
  }
}
