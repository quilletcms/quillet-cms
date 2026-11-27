import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Model } from 'mongoose'
import type { IdLike } from '../common/id'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { SINGLETONS_PREFIX } from '../schemas/singletons'
import { parseFolderSettings, type FolderSettings } from './folder-settings'
import {
  INDEX_KEY,
  INDEX_SEGMENT,
  ancestorFoldersOf,
  indexFolderOf,
  parseKey,
  type ParsedKey,
} from './key.util'
import { LAKES_PREFIX } from './lake-key'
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

/**
 * The folders where a `defaultSchema` is inert, as key prefixes.
 *
 * The three reserved folders, each for its own reason: a document under
 * `_schemas/` *is* a schema, one under `_singletons/` is bound by its key or by
 * nothing (§6.6), and one under `_lakes/` is a map of references with no schema
 * at all. So a `defaultSchema` on `_schemas/_index`, `_singletons/_index` or
 * `_lakes/_index` — or one inherited from the root — is inert whatever it names.
 *
 * One list for both readers: `folderDefaultsApplyTo` below, and the folder
 * clause of `countBoundTo`, which writes the same exclusions as a query.
 */
export const FOLDERS_WITHOUT_DEFAULTS: readonly string[] = [
  SCHEMAS_PREFIX,
  SINGLETONS_PREFIX,
  LAKES_PREFIX,
]

/**
 * Whether a folder's `defaultSchema` can bind anything at this key: anywhere
 * but under `FOLDERS_WITHOUT_DEFAULTS`.
 *
 * One predicate for the three questions that turn on it — what a document
 * inherits, whether an `_index` may name a singleton, and whether one counts
 * against turning the flag on — because two of them refusing where the third
 * ignores is how a document ends up frozen holding a value nothing reads.
 */
export function folderDefaultsApplyTo(key: string): boolean {
  return !FOLDERS_WITHOUT_DEFAULTS.some((prefix) => key.startsWith(prefix))
}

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
   * Every `_index` in the environment that names `name` as its `defaultSchema`.
   *
   * The mirror of the refusal that stops an `_index` naming a singleton
   * (`folderCannotDefaultTo`): turning the flag on is refused while a folder
   * still names the component, so the two values can never coexist and neither
   * write is ever left refusing a body the other one created. Exactly the same
   * set as that refusal, which is why both skip the reserved folders through
   * `folderDefaultsApplyTo` — a `defaultSchema` there is inert, so counting it
   * would be a refusal about nothing, and refusing it on write would freeze a
   * document over a value nothing reads. A pair of checks that disagreed about
   * which folders count would leave one of them frozen either way, which is the
   * whole thing this is here to avoid.
   *
   * Every locale, for the same reason: folder settings are read from the
   * default locale's row, but an `_index` in any locale is refused on write.
   *
   * Two queries — the `_index` rows in one range-free scan of the key index,
   * their current bodies in one `$in` — and it is read on one write only, the
   * one that turns `x-quillet.singleton` on.
   *
   * Unbounded, like `defaultSchemasByFolder` and for the same reason: a
   * decision may not rest on a truncated read. It used to stop at two thousand
   * rows, and past that it reported no folder and the flag went on — leaving
   * an `_index` that names the component permanently unsavable, not even to
   * change its title, and every document written into that folder refused as a
   * second instance. It reads one row per folder per locale, which is the
   * shape of the content tree rather than of the content.
   */
  async foldersDefaultingTo(
    projectId: IdLike,
    envId: IdLike,
    name: string,
    session?: ClientSession | null,
  ): Promise<string[]> {
    const indexes = await this.documents
      .find({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key: INDEX_KEY,
        deletedAt: null,
      })
      .select({ key: 1, currentVersionId: 1 })
      .sort({ key: 1, locale: 1 })
      .session(session ?? null)
      .lean<{ key: string; currentVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const versionIds = indexes
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    if (versionIds.length === 0) return []

    const versions = await this.versions
      .find({ _id: { $in: versionIds } })
      .select({ content: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
      .exec()
    const contentByVersion = new Map(versions.map((v) => [String(v._id), v.content]))

    const naming: string[] = []
    for (const row of indexes) {
      const content = row.currentVersionId
        ? contentByVersion.get(String(row.currentVersionId))
        : undefined
      if (content === undefined) continue
      // Through the same parser the binding is read with, so a malformed
      // `defaultSchema` — which names nothing — counts for nothing here either.
      if (!folderDefaultsApplyTo(row.key)) continue
      if (parseFolderSettings(content).defaultSchema === name && !naming.includes(row.key)) {
        naming.push(row.key)
      }
    }
    return naming
  }

  /**
   * Every folder in the environment whose `_index` names a `defaultSchema`,
   * as a slash-terminated prefix mapped to the component it binds.
   *
   * The whole tree rather than the folders naming one component, because
   * "which component does a key inherit" is decided by the *deepest* ancestor
   * that names any — so a folder naming something else is what stops a folder
   * above it from binding the keys below.
   *
   * Unbounded, and that is the point: it feeds a refusal, and a refusal decided
   * from a truncated read says yes where it meant no. It reads one row per
   * folder — `_index` documents in the default locale, which is where every
   * folder setting is read from (`effectiveSettingsFor`) — so the set is the
   * shape of the content tree rather than of the content.
   */
  async defaultSchemasByFolder(
    projectId: IdLike,
    envId: IdLike,
    defaultLocale: string,
    session?: ClientSession | null,
  ): Promise<Map<string, string>> {
    const indexes = await this.documents
      .find({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key: INDEX_KEY,
        locale: defaultLocale,
        deletedAt: null,
      })
      .select({ key: 1, currentVersionId: 1 })
      .sort({ key: 1 })
      .session(session ?? null)
      .lean<{ key: string; currentVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const versionIds = indexes
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    if (versionIds.length === 0) return new Map()

    const versions = await this.versions
      .find({ _id: { $in: versionIds } })
      .select({ content: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
      .exec()
    const contentByVersion = new Map(versions.map((v) => [String(v._id), v.content]))

    const byFolder = new Map<string, string>()
    for (const row of indexes) {
      const folder = indexFolderOf(row.key)
      if (folder === null) continue
      // The reserved folders bind nothing whatever their `_index` says, which
      // is the same `folderDefaultsApplyTo` rule every other reader applies.
      if (!folderDefaultsApplyTo(row.key)) continue
      const content = row.currentVersionId
        ? contentByVersion.get(String(row.currentVersionId))
        : undefined
      if (content === undefined) continue
      const name = parseFolderSettings(content).defaultSchema
      if (typeof name === 'string') byFolder.set(folder, name)
    }
    return byFolder
  }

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
      // None of these has a body a folder's default could describe: an `_index`
      // *is* the settings that carry the default, and the two reserved folders
      // are `folderDefaultsApplyTo`'s business — so none of them may inherit
      // the default and report it as a binding of its own. Every other field
      // still inherits; an `_index` is inside the folder it configures.
      if (parsed.isIndex || !folderDefaultsApplyTo(key)) resolved.defaultSchema = null
      byKey.set(key, resolved)
    }
    return byKey
  }
}
