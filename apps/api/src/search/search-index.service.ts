import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type AnyBulkWriteOperation, type Model } from 'mongoose'
import { AssetUrls } from '../assets/asset-urls'
import { FoldersService } from '../documents/folders.service'
import { INDEX_KEY, ancestorFolders, isValidKey } from '../documents/key.util'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { searchEnabled } from '../projects/search-setting'
import { isSchemaKey } from '../schemas/schema-key'
import { extractEntries } from './extract'
import { languageFor } from './language'
import { SearchEntry, type SearchEntryDocument } from './schemas/search-entry.schema'

/** What the index needs to know about the project a document belongs to. */
type ProjectFacts = {
  _id: Types.ObjectId
  slug: string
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
 * serve one; a `_schemas/…` document is a rule rather than content. Neither is
 * filtered downstream — they simply never enter, which is the property §11
 * states as "the index carries no policy". A key the grammar rejects is
 * skipped rather than thrown on: these come straight out of the database, and
 * one unusable row must not stop a rebuild.
 */
function isIndexable(key: string): boolean {
  return isValidKey(key) && !INDEX_KEY.test(key) && !isSchemaKey(key)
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
   * The project as the index reads it, or `null` for one that is not there.
   *
   * `defaultLocale` because folder settings are resolved against it, `slug`
   * because the asset URL matcher is built from it, `settings` for the toggle
   * and `locales` for the removed-locale sweep.
   */
  protected async projectFacts(projectId: string): Promise<ProjectFacts | null> {
    return this.projects
      .findById(projectId)
      .select({ slug: 1, defaultLocale: 1, locales: 1, settings: 1 })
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
    const settings = await this.folders.effectiveSettings(
      projectId,
      envId,
      key,
      project.defaultLocale,
      'published',
    )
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
      this.assetUrls.matcherFor(project.slug),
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
    await this.entries.bulkWrite(operations)
    return extracted.length
  }
}
