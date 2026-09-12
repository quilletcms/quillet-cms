import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Model } from 'mongoose'
import type { IdLike } from '../common/id'
import { isSchemaKey } from '../schemas/schema-key'
import { isSingletonKey } from '../schemas/singletons'
import { parseFolderSettings, type FolderSettings } from './folder-settings'
import { INDEX_SEGMENT, ancestorFoldersOf, parseKey, type ParsedKey } from './key.util'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'

/**
 * Folder settings with the three the rest of the system may never see absent.
 *
 * `searchable` and `syncSource` are decisions every write and every index pass
 * has to make, and `defaultSchema` is one every document view reports, so they
 * are resolved here once rather than defaulted again at each call site — where
 * the copies would eventually disagree. `defaultSchema` is `string | null`
 * rather than optional because "no folder names one" is an answer a view
 * serves, not an absence a caller has to interpret.
 */
export type EffectiveFolderSettings = Required<Pick<FolderSettings, 'searchable' | 'syncSource'>> &
  Omit<FolderSettings, 'defaultSchema'> & { defaultSchema: string | null }

/**
 * Which version of an `_index` a resolution reads.
 *
 * `current` is the draft head: a policy takes effect when it is saved, which is
 * what the management API and every write path want. `published` is what
 * delivery wants, because nothing on that surface may be answered from a draft
 * — a `defaultSchema` an editor is still trying out must not change what a
 * reader is told about the pages already live under it.
 */
export type SettingsSource = 'current' | 'published'

/** What a folder gets when no `_index` above it says otherwise. */
export const FOLDER_DEFAULTS: EffectiveFolderSettings = {
  searchable: true,
  syncSource: 'any',
  defaultSchema: null,
}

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
   * The settings come from the `_index`'s *current* version by default, so
   * saving `syncSource: "dashboard"` takes effect at once instead of only after
   * someone remembers to publish the folder's metadata. `source: 'published'`
   * asks for what is live instead, which is the only thing delivery may read.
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
    source: SettingsSource = 'current',
  ): Promise<EffectiveFolderSettings> {
    // Parsed here rather than left to the batch below, which is deliberately
    // forgiving: one caller asking about one key got it from a request, and a
    // key the grammar rejects has to throw rather than quietly come back with
    // the defaults — a document nobody could ever have written must not be
    // told what it would inherit.
    parseKey(key)
    const resolved = await this.effectiveSettingsFor(projectId, envId, [key], defaultLocale, source)
    return resolved.get(key) ?? { ...FOLDER_DEFAULTS }
  }

  /**
   * The same answer for many keys at once, as a map from key to its settings.
   *
   * Still two queries, whatever the number of keys: a listing resolves the
   * settings of a whole page of documents, and doing it a key at a time would
   * be the N+1 that turns a 100-row page into 200 round trips. The ancestors of
   * every key are unioned first, so a folder shared by fifty documents is read
   * once.
   *
   * A key the grammar rejects is skipped rather than thrown on — the callers
   * pass keys straight out of the database, and one unusable row must not make
   * the whole page unreadable.
   */
  async effectiveSettingsFor(
    projectId: IdLike,
    envId: IdLike,
    keys: string[],
    defaultLocale: string,
    source: SettingsSource = 'current',
    /**
     * The transaction to read in, for the one caller that has to.
     *
     * A push may write a folder's `_index` and the documents under it in one
     * command, and those documents have to be measured against the default that
     * push is establishing. Left out — which is every other caller — the
     * settings are read as committed, which is what `assertMayWrite` wants: a
     * folder's policy is about the folder, not about the change being made to
     * it.
     */
    session?: ClientSession | null,
  ): Promise<Map<string, EffectiveFolderSettings>> {
    const parsedByKey = new Map<string, ParsedKey>()
    for (const key of keys) {
      if (parsedByKey.has(key)) continue
      try {
        parsedByKey.set(key, parseKey(key))
      } catch {
        continue
      }
    }
    const indexKeys = new Set<string>()
    for (const parsed of parsedByKey.values()) {
      for (const folder of ancestorFoldersOf(parsed)) indexKeys.add(folder + INDEX_SEGMENT)
    }
    if (indexKeys.size === 0) return new Map()

    const indexes = await this.documents
      .find({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key: { $in: [...indexKeys] },
        locale: defaultLocale,
        deletedAt: null,
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .session(session ?? null)
      .lean()
      .exec()

    // Both pointers are selected and one is chosen, rather than the projection
    // being built from `source`: one extra id per folder costs nothing, and the
    // alternative is a dynamic key the types can only be told about by hand.
    //
    // A pinned read (`at=`) would want the version live at that instant rather
    // than the one live now; that fidelity is deferred — a time-travelling
    // listing reports today's folder settings.
    const versionIdOf = (doc: (typeof indexes)[number]) =>
      source === 'published' ? doc.publishedVersionId : doc.currentVersionId

    // An `_index` that has never been written past its creation has no current
    // version, and one nobody has published has no published one; either way it
    // configures nothing rather than being an error.
    const versionIds = indexes
      .map(versionIdOf)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)

    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ content: 1 })
          .session(session ?? null)
          .lean()
          .exec()
      : []
    const contentByVersion = new Map(versions.map((v) => [String(v._id), v.content]))

    const settingsByKey = new Map<string, FolderSettings>()
    for (const doc of indexes) {
      const versionId = versionIdOf(doc)
      const content = versionId ? contentByVersion.get(String(versionId)) : undefined
      // A missing version, or content that is not an object at all (someone
      // saved a Markdown `_index`), is skipped rather than thrown on: malformed
      // folder metadata must never make the documents beneath it unreadable.
      if (content === undefined) continue
      settingsByKey.set(doc.key, parseFolderSettings(content))
    }

    const byKey = new Map<string, EffectiveFolderSettings>()
    for (const [key, parsed] of parsedByKey) {
      // Outermost first, so each folder overwrites only the fields it names and
      // the deepest one to name a field is the one that wins it.
      const resolved: EffectiveFolderSettings = { ...FOLDER_DEFAULTS }
      for (const folder of ancestorFoldersOf(parsed)) {
        const settings = settingsByKey.get(folder + INDEX_SEGMENT)
        if (settings) Object.assign(resolved, settings)
      }
      // None of these three has a body a folder's default could describe: an
      // `_index` *is* the settings that carry the default, a schema document is
      // the schema itself, and a key under `_singletons/` is bound by its key
      // or by nothing at all (§6.6) — so none of them may inherit the default
      // and report it as a binding of its own. Every other field still inherits
      // — an `_index` is inside the folder it configures.
      if (parsed.isIndex || isSchemaKey(key) || isSingletonKey(key)) resolved.defaultSchema = null
      byKey.set(key, resolved)
    }
    return byKey
  }
}
