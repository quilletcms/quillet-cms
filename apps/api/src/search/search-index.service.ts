import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type AnyBulkWriteOperation, type Model } from 'mongoose'
import { AssetUrls } from '../assets/asset-urls'
import {
  FOLDER_DEFAULTS,
  FoldersService,
  type EffectiveFolderSettings,
} from '../documents/folders.service'
import { ABOVE_EVERY_KEY, INDEX_KEY, ancestorFolders, isValidKey } from '../documents/key.util'
import { isLakeKey } from '../documents/lake-key'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { searchEnabled } from '../projects/search-setting'
import { isSchemaKey } from '../schemas/schema-key'
import { extractEntries } from './extract'
import { REINDEX_BATCH } from './inputs'
import { languageFor } from './language'
import { SearchEntry, type SearchEntryDocument } from './schemas/search-entry.schema'

/** What the index needs to know about the project a document belongs to. */
type ProjectFacts = {
  _id: Types.ObjectId
  slug: string
  /** Absent on a project saved before renames existed: a lean read applies no defaults. */
  previousSlugs?: string[]
  defaultLocale: string
  locales: string[]
  settings: Record<string, unknown>
}

/** What the index needs to know about the document row. */
type DocumentFacts = {
  key: string
  locale: string
  type: string
  title: string | null
  tags: string[]
  searchable: boolean | null
  publishedVersionId: Types.ObjectId | null
  deletedAt: Date | null
}

const oid = (id: string | Types.ObjectId): Types.ObjectId => new Types.ObjectId(id)

/**
 * Whether a key may ever have an entry (spec §5.2, step 1).
 *
 * An `_index` is a folder's settings and `parseDeliveryKey` already refuses to
 * serve one; a `_schemas/…` document is a rule rather than content, and a
 * `_lakes/…` document is a map of references to copies that are indexed in
 * their own right. None is filtered downstream — they simply never enter, which is the property §11
 * states as "the index carries no policy". A key the grammar rejects is
 * skipped rather than thrown on: these come straight out of the database, and
 * one unusable row must not stop a rebuild.
 */
function isIndexable(key: string): boolean {
  return isValidKey(key) && !INDEX_KEY.test(key) && !isSchemaKey(key) && !isLakeKey(key)
}

/** Mongo's "a unique index rejected this write" code. */
const DUPLICATE_KEY = 11000

/**
 * Whether a bulk write failed only because something else wrote the same entry
 * first.
 *
 * Its own predicate rather than `isDuplicateKeyOn`: that one reads `keyPattern`
 * off the error, and a `bulkWrite` reports its failures in `writeErrors`
 * instead — so the named-index check it exists for cannot be made here. The
 * collection has exactly one unique index, which is what makes the code alone
 * enough.
 */
function isDuplicateKey(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  if ('code' in err && err.code === DUPLICATE_KEY) return true
  const writeErrors: unknown = 'writeErrors' in err ? err.writeErrors : undefined
  if (!Array.isArray(writeErrors)) return false
  return writeErrors.some(
    (one: unknown) =>
      typeof one === 'object' && one !== null && 'code' in one && one.code === DUPLICATE_KEY,
  )
}

/**
 * Writing the search index: the only thing in this API that puts a row in
 * `search_entries`.
 *
 * Nothing calls it on the write path. `SearchIndexListener` calls it after a
 * commit, and the rebuild route calls it in a loop — which is what keeps
 * publishing unaware that an index exists, exactly as it is unaware of the
 * delivery cache.
 */
@Injectable()
export class SearchIndexService {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    private readonly folders: FoldersService,
    // For the json walk alone: the pattern that recognises an asset URL is
    // derived from the one that writes them, so the two cannot drift.
    private readonly assetUrls: AssetUrls,
  ) {}

  /**
   * Brings one document-locale's entries up to date, or takes them away.
   *
   * §5.2's five steps, minus the generation bump, which belongs to the
   * listener: this is also called in a loop by the rebuild, and one bump per
   * document would be one `INCR` per document of an environment.
   */
  async indexDocument(
    projectId: string,
    envId: string,
    key: string,
    locale: string,
  ): Promise<void> {
    if (!isIndexable(key)) return
    const project = await this.projectFacts(projectId)
    // A publish into a project with search off writes nothing at all, so no
    // entries accumulate behind a closed toggle and turning it on is always a
    // backfill (§5.6). The entries are already gone — the toggle deleted them
    // — so there is nothing here to clean up.
    if (project === null || !searchEnabled(project)) return
    await this.writeDocument(project, envId, key, locale)
  }

  /** Every entry of one document-locale, gone. The unpublish and the delete path alike. */
  async dropDocument(projectId: string, envId: string, key: string, locale: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId), envId: oid(envId), key, locale })
  }

  /** Every entry of one environment, gone. */
  async dropEnvironment(projectId: string, envId: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId), envId: oid(envId) })
  }

  /** Every entry of one project, in every environment, gone (§5.6). */
  async dropProject(projectId: string): Promise<void> {
    await this.entries.deleteMany({ projectId: oid(projectId) })
  }

  /** How many entries the index holds for an environment — what a rebuild reports. */
  async countEntries(projectId: string, envId: string): Promise<number> {
    return this.entries.countDocuments({ projectId: oid(projectId), envId: oid(envId) }).exec()
  }

  /**
   * Re-evaluates `searchable` for every published document under `path`
   * (spec §5.3).
   *
   * Run when a folder's `_index` is published, unpublished or deleted — all
   * three raise `PUBLISH_CHANGED`, and a *save* raises `FOLDER_SETTINGS_CHANGED`
   * and moves no published version, so it correctly moves nothing. The event
   * says nothing about what changed, so the whole subtree is re-evaluated:
   * entries appear for documents that just became searchable and vanish for the
   * ones that stopped being.
   *
   * `path` is slash-terminated, `''` for the project root — where the pass is
   * the whole environment. It is awaited anyway, unlike the import's rebuild
   * and the toggle-on backfill: publishing a root `_index` with
   * `searchable: false` is somebody deciding their content must stop being
   * findable, and the 200 on that publish should mean it has.
   */
  async reindexSubtree(projectId: string, envId: string, path: string): Promise<void> {
    const project = await this.projectFacts(projectId)
    if (project === null || !searchEnabled(project)) return
    await this.walk(project, envId, path, async (row, folder) => {
      await this.writeDocument(project, envId, row.key, row.locale, folder)
    })
  }

  /**
   * Rebuilds an environment's whole index and answers what it did (§5.5).
   *
   * `documents` counts **distinct keys**; `entries` counts rows, which is
   * where a page's translations show up.
   *
   * Idempotent: running it twice writes the same rows and answers the same
   * counts. What makes it so is the sweep at the end — every entry whose
   * `updatedAt` is older than the moment the pass started is one this pass did
   * not write, so an entry for a document that was unpublished while the index
   * was not listening, or for a `(key, locale)` the walk never sees, is gone.
   * The pairs are not collected and compared, because that is a set
   * proportional to the environment held in memory to answer a question one
   * timestamp already answers.
   */
  async reindexEnvironment(
    projectId: string,
    envId: string,
  ): Promise<{ documents: number; entries: number }> {
    const project = await this.projectFacts(projectId)
    if (project === null || !searchEnabled(project)) return { documents: 0, entries: 0 }

    // Before the first write, so an entry written by this pass can never be
    // older than it. A clock that went backwards would make the sweep delete
    // rows it had just written; `updatedAt` is set from the same process, so
    // the comparison is with itself.
    const startedAt = new Date()
    let documents = 0
    // Distinct *keys*, not document-locales: a page published in two locales
    // is one document, and its translations are what `entries` counts. The
    // walk is sorted on `(key, locale)`, so the previous key is all it takes —
    // a set of every key would be memory proportional to the environment, the
    // cost §5.5 refuses for the sweep.
    let lastKey: string | null = null
    let abandoned = false
    await this.walk(
      project,
      envId,
      '',
      async (row, folder) => {
        if (row.key !== lastKey) {
          documents += 1
          lastKey = row.key
        }
        await this.writeDocument(project, envId, row.key, row.locale, folder)
      },
      // Between pages: a backfill of a large environment outlives the request
      // that started it, and an owner who changes their mind and turns search
      // off has already had every entry deleted — a pass that read the toggle
      // once would write them all back, one page at a time, behind the 200
      // that promised they were gone.
      async () => {
        if (await this.stillEnabled(projectId)) return true
        abandoned = true
        return false
      },
    )

    // And once more before the sweep, because the last page is as good a
    // moment for the toggle to move as any other. Whatever this pass wrote
    // after `dropProject` had already run is taken back here: re-checking
    // narrows that race and only a delete closes it.
    if (abandoned || !(await this.stillEnabled(projectId))) {
      await this.dropEnvironment(projectId, envId)
      return { documents, entries: 0 }
    }
    await this.entries.deleteMany({
      projectId: oid(projectId),
      envId: oid(envId),
      updatedAt: { $lt: startedAt },
    })
    return { documents, entries: await this.countEntries(projectId, envId) }
  }

  /** Whether the project still has search on, read again rather than remembered. */
  private async stillEnabled(projectId: string): Promise<boolean> {
    const project = await this.projectFacts(projectId)
    return project !== null && searchEnabled(project)
  }

  /**
   * Drops every entry written in a locale the project no longer has.
   *
   * The event carries the environments and not the locales, deliberately — the
   * only correct reaction to it is to read the project again — so the list is
   * read here.
   */
  async dropUnlistedLocales(projectId: string, envIds: string[]): Promise<void> {
    const project = await this.projectFacts(projectId)
    if (project === null) return
    for (const envId of envIds) {
      await this.entries.deleteMany({
        projectId: oid(projectId),
        envId: oid(envId),
        locale: { $nin: project.locales },
      })
    }
  }

  /**
   * Every published, live document row under `path`, in batches, oldest id
   * first.
   *
   * Keyset paging on `_id` rather than `skip`: a `skip` of n is a scan of n,
   * so a rebuild of ten thousand documents would be a hundred scans of an
   * ever-growing prefix. The range on `key` is the same slash-terminated
   * prefix scan a listing uses, closed with `ABOVE_EVERY_KEY` — which is a fact
   * about the key grammar, not a regular expression built from a caller's
   * string.
   */
  private async walk(
    project: ProjectFacts,
    envId: string,
    path: string,
    visit: (row: { key: string; locale: string }, folder: EffectiveFolderSettings) => Promise<void>,
    /**
     * Asked between pages, and the walk stops on `false`.
     *
     * For the one pass that can outlive the reason it was started; the folder
     * pass is awaited by the publish that asked for it and leaves this out.
     */
    between?: () => Promise<boolean>,
  ): Promise<void> {
    const filter: Record<string, unknown> = {
      projectId: project._id,
      envId: oid(envId),
      publishedVersionId: { $ne: null },
      deletedAt: null,
      ...(path ? { key: { $gte: path, $lt: path + ABOVE_EVERY_KEY } } : {}),
    }
    let after: { key: string; locale: string } | null = null
    for (;;) {
      // The cursor is the sort key, so paging reads the same index the filter
      // does: `{ projectId, envId, key, locale }` is unique on `documents`,
      // which makes `(key, locale)` both a total order and a seek rather than
      // a skip. Sorting on `_id` instead would be a blocking sort of every
      // matching row on every page, because no index reaches it from
      // `projectId, envId`.
      const cursor =
        after === null
          ? null
          : {
              $or: [{ key: { $gt: after.key } }, { key: after.key, locale: { $gt: after.locale } }],
            }
      const batch: { key: string; locale: string }[] = await this.documents
        .find(cursor === null ? filter : { ...filter, ...cursor })
        .select({ key: 1, locale: 1 })
        .sort({ key: 1, locale: 1 })
        .limit(REINDEX_BATCH)
        .lean<{ key: string; locale: string }[]>()
        .exec()
      if (batch.length === 0) return
      // An `_index` or a schema key is dropped here rather than inside
      // `writeDocument`, so a folder's own settings document never counts
      // against a rebuild's `documents` total.
      const rows = batch.filter((row) => isIndexable(row.key))
      // Two queries for the whole page rather than two per document: a
      // hundred keys share most of their ancestors, and `effectiveSettingsFor`
      // unions them before reading a single `_index`.
      const settings =
        rows.length === 0
          ? new Map<string, EffectiveFolderSettings>()
          : await this.folders.effectiveSettingsFor(
              project._id,
              envId,
              rows.map((row) => row.key),
              project.defaultLocale,
              'published',
            )
      for (const row of rows) {
        await visit(row, settings.get(row.key) ?? { ...FOLDER_DEFAULTS })
      }
      const last = batch[batch.length - 1]
      after = { key: last.key, locale: last.locale }
      if (between !== undefined && !(await between())) return
    }
  }

  /**
   * The project as the index reads it, or `null` for one that is not there.
   *
   * `defaultLocale` because folder settings are resolved against it, `slug`
   * because the asset URL matcher is built from it, `settings` for the toggle
   * and `locales` for the removed-locale sweep.
   */
  protected async projectFacts(projectId: string): Promise<ProjectFacts | null> {
    return this.projects
      .findById(projectId)
      .select({ slug: 1, previousSlugs: 1, defaultLocale: 1, locales: 1, settings: 1 })
      .lean<ProjectFacts | null>()
      .exec()
  }

  /**
   * Steps 2 to 4 of §5.2, for a project already read.
   *
   * Answers how many entries it wrote, which is what the rebuild counts. The
   * project is passed in rather than read here because the passes call this
   * once per document and would otherwise re-read one row per document of an
   * environment.
   */
  protected async writeDocument(
    project: ProjectFacts,
    envId: string,
    key: string,
    locale: string,
    /**
     * The folder settings for this key, already resolved.
     *
     * The passes resolve a whole page of keys in two queries and hand the
     * answer in; left out — which is `indexDocument`, one document on its own
     * — they are read here. A rebuild that let this default would be two
     * settings queries per document of an environment.
     */
    folder?: EffectiveFolderSettings,
  ): Promise<number> {
    const projectId = project._id.toString()
    const row = await this.documents
      .findOne({ projectId: oid(projectId), envId: oid(envId), key, locale })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        tags: 1,
        searchable: 1,
        publishedVersionId: 1,
        deletedAt: 1,
      })
      .lean<DocumentFacts | null>()
      .exec()

    // No row, deleted, or nothing published: the unpublish path and the delete
    // path, and they are the same path.
    if (row === null || row.deletedAt !== null || row.publishedVersionId === null) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    // The folder's half comes from the **published** `_index` — the read
    // `SettingsSource` reserves for delivery — because a folder's search
    // policy is part of what the public web is served and moves when the
    // folder's metadata is published. The document's own flag is a field on
    // the row and needs no publish, which is what `SEARCHABLE_CHANGED`
    // carries.
    const settings =
      folder ??
      (await this.folders.effectiveSettings(
        projectId,
        envId,
        key,
        project.defaultLocale,
        'published',
      ))
    if ((row.searchable ?? settings.searchable) === false) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    const version = await this.versions
      .findById(row.publishedVersionId)
      .select({ content: 1 })
      .lean<{ content?: unknown } | null>()
      .exec()
    if (version === null) {
      await this.dropDocument(projectId, envId, key, locale)
      return 0
    }

    const extracted = extractEntries(
      row.type,
      version.content,
      this.assetUrls.matcherFor(project.slug, project.previousSlugs),
    )
    const now = new Date()
    const common = {
      projectId: oid(projectId),
      envId: oid(envId),
      key,
      locale,
      // The document's `title`, or its last key segment where it has none, on
      // every entry — so a section hit ranks on the page's title too.
      title: row.title ?? key.slice(key.lastIndexOf('/') + 1),
      language: languageFor(locale),
      tags: row.tags ?? [],
      folders: ancestorFolders(key),
      publishedVersionId: row.publishedVersionId,
      updatedAt: now,
    }

    // One `bulkWrite`: an upsert per entry keyed on the unique index, plus one
    // delete of every section this document no longer has. One round trip, and
    // the delete is what retires a heading somebody removed.
    const operations: AnyBulkWriteOperation<SearchEntry>[] = extracted.map((entry) => ({
      updateOne: {
        filter: {
          projectId: common.projectId,
          envId: common.envId,
          key,
          locale,
          sectionId: entry.sectionId,
        },
        update: { $set: { ...common, ...entry } },
        upsert: true,
      },
    }))
    operations.push({
      deleteMany: {
        filter: {
          projectId: common.projectId,
          envId: common.envId,
          key,
          locale,
          sectionId: { $nin: extracted.map((entry) => entry.sectionId) },
        },
      },
    })
    await this.write(operations)
    return extracted.length
  }

  /**
   * The bulk write, run again once if a unique index refused it.
   *
   * Two upserts on the same `(key, locale, sectionId)` — a rebuild and a
   * publish of the same page arriving together — can both miss the row and
   * both try to insert it, and Mongo answers the loser `E11000`. The write is
   * ordered, so without this the rest of the document's sections would be
   * abandoned and the rebuild would be lossy for that page. The operations are
   * idempotent, so running them again is the whole fix; a second failure is a
   * real one and is thrown.
   */
  private async write(operations: AnyBulkWriteOperation<SearchEntry>[]): Promise<void> {
    try {
      await this.entries.bulkWrite(operations)
    } catch (err) {
      if (!isDuplicateKey(err)) throw err
      await this.entries.bulkWrite(operations)
    }
  }
}
