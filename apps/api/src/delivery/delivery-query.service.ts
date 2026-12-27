import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model, type QueryFilter } from 'mongoose'
import { parseFolderSettings, type FolderSettings } from '../documents/folder-settings'
import { FoldersService } from '../documents/folders.service'
import { defaultLocaleBindings } from '../documents/bases'
import { effectiveSchemaOf, NO_KEY_BINDING } from '../documents/views'
import { ABOVE_EVERY_KEY, indexFolderOf, INDEX_KEY } from '../documents/key.util'
import { isLakeKey } from '../documents/lake-key'
import type { ReadSource, ResolveContext } from '../documents/resolver.service'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { isSchemaKey } from '../schemas/schema-key'
import type { ListQuery } from './inputs'
import {
  byOrderThen,
  toFolderMeta,
  toFolderView,
  toItemView,
  type DeliveryFolderView,
  type DeliveryListView,
} from './views'

/** One candidate row, with only the fields a listing can possibly need. */
type CandidateRow = {
  _id: Types.ObjectId
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  schemaName: string | null
  /** The component the stored body was written under — the floor under the four. */
  boundSchema: string | null
  publishedVersionId: Types.ObjectId | null
  /** The draft's pointer — what a preview listing is built from. */
  currentVersionId: Types.ObjectId | null
}

/** A candidate that turned out to have something published at the instant. */
type LiveRow = { row: CandidateRow; version: DocumentVersionDocument }

/**
 * The delivery API's navigation query: what is published under a folder.
 *
 * Separate from `DocumentsQueryService` because it answers a different
 * question. That one pages through an environment's *documents* — every locale
 * a row at a time, drafts included, with a cursor. This one describes what a
 * reader can actually see: published versions, both locales collapsed into
 * one entry per key, and the folder tree drawn around them. Sharing the two
 * would mean one query that had to be told which of those it was doing, and the
 * failure mode of getting that wrong is a draft on the public web.
 *
 * `source` is the one thing a caller may change, and only a verified preview
 * token may change it (§6): `draft` swaps the version each row contributes and
 * nothing else, so a preview listing is the navigation a reader will get once
 * the drafts are published.
 *
 * Two queries whatever the folder holds: the candidate rows (both locales, and
 * the `_index` rows of the same subtree) and their published versions in one
 * `$in`. A third and fourth — the folder tree's `_index` rows and their bodies
 * — are read only when something on the page inherits its schema from a folder,
 * which `effectiveSchemas` decides.
 */
@Injectable()
export class DeliveryQueryService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
  ) {}

  async list(ctx: ResolveContext, query: ListQuery, source: ReadSource): Promise<DeliveryListView> {
    const rows = await this.candidates(ctx, query)
    const live =
      source === 'draft' ? await this.current(rows) : await this.published(rows, query.at)

    // Folder settings, schema documents and data lakes are all reserved: none
    // is an item, and dropping them here also keeps `_schemas/` and `_lakes/`
    // out of `folders`, which is derived from whatever content survives this
    // filter.
    const content = live.filter(
      (entry) =>
        !INDEX_KEY.test(entry.row.key) && !isSchemaKey(entry.row.key) && !isLakeKey(entry.row.key),
    )
    const chosen = this.collapseLocales(content, ctx.defaultLocale, query)
    const schemas = await this.effectiveSchemas(chosen, ctx)
    const items = chosen.map((entry) =>
      toItemView(entry.row, entry.version, schemas.get(entry.row.key) ?? null),
    )
    const settingsByFolder = settingsOf(live, ctx.defaultLocale)
    // The prefix's own `_index`, keyed by the slash-terminated folder it
    // configures — which is exactly what `query.prefix` is, including `''` for
    // the root, whose settings document is the bare key `_index`.
    const own = settingsByFolder.get(query.prefix) ?? null

    return {
      prefix: query.prefix,
      locale: query.locale,
      folder: own ? toFolderMeta(own) : null,
      folders: this.foldersOf(content, settingsByFolder, query),
      items,
    }
  }

  /**
   * The schema in force for each item, through the one `effectiveSchemaOf` the
   * management view is also built from.
   *
   * The folder tree is resolved for the whole page in one pass, and not at all
   * when nothing on it inherits: every listing of md pages, and every listing
   * whose documents all name their own. It is read through `FoldersService`
   * rather than derived from the `_index` rows this listing already holds,
   * because those stop at the requested prefix — and a `defaultSchema` set two
   * folders above it binds the documents below just the same.
   *
   * The *current* `_index`, not the published one. Which schema is in force is
   * read from the current folder settings on every surface (design §3.1): it is
   * what the dashboard shows beside a document, what its last save was measured
   * against, and what a publish refuses it for — so a listing reporting a
   * different one would be reporting a binding nothing else in the system uses.
   * This is metadata *about* a document rather than the document, so it does not
   * cross the line the rest of this surface holds: no draft *content* is served.
   * A save of an `_index` retires the environment's listings
   * (`FOLDER_SETTINGS_CHANGED`), so the answer does not sit in the cache behind
   * the change.
   *
   * A pinned read (`at=`) still gets the settings as they are now rather than
   * the ones live then — that fidelity is deferred.
   */
  private async effectiveSchemas(
    items: LiveRow[],
    ctx: ResolveContext,
  ): Promise<Map<string, string | null>> {
    // Only a json document with no name of its own needs the folder tree at
    // all; `effectiveSchemaOf` decides the rest from the row.
    const inheriting = items.filter(
      (entry) => entry.row.type === 'json' && (entry.row.schemaName ?? null) === null,
    )

    const [settings, bound] = await Promise.all([
      inheriting.length
        ? this.folders.effectiveSettingsFor(
            ctx.projectId,
            ctx.envId,
            inheriting.map((entry) => entry.row.key),
            ctx.defaultLocale,
          )
        : null,
      // The key's binding, one query for the page: an item collapsed to its
      // translation names no schema of its own, and reporting `null` there
      // would disagree with every surface that measures the body. Both halves
      // of that row, because a row bound by its stamp alone binds its key.
      defaultLocaleBindings(
        this.documents,
        ctx,
        items.map((entry) => entry.row),
      ),
    ])

    return new Map(
      items.map((entry) => [
        entry.row.key,
        effectiveSchemaOf(
          { ...entry.row, boundSchema: entry.row.boundSchema ?? null },
          settings?.get(entry.row.key)?.defaultSchema ?? null,
          bound.get(entry.row.key) ?? NO_KEY_BINDING,
        ).effectiveSchema,
      ]),
    )
  }

  /**
   * Every row a listing could be built from, in one query.
   *
   * Both locales, because a key with nothing published in the locale that was
   * asked for still appears through the default — and the `_index` rows of the
   * same subtree, because they are what gives each folder its title and they
   * live in the very key range already being scanned. Fetching them separately
   * would be a second query for rows this one is stepping over anyway.
   *
   * The tag filter applies only to content: a folder's metadata is not tagged,
   * and filtering it away would leave the folders of a filtered listing
   * unnamed.
   */
  private async candidates(ctx: ResolveContext, query: ListQuery): Promise<CandidateRow[]> {
    const locales =
      query.locale === ctx.defaultLocale ? [query.locale] : [query.locale, ctx.defaultLocale]

    const conditions: QueryFilter<DocumentDocument>[] = [
      { projectId: new Types.ObjectId(ctx.projectId), envId: new Types.ObjectId(ctx.envId) },
      // A document deleted after the instant being read was still there then.
      query.at
        ? { $or: [{ deletedAt: null }, { deletedAt: { $gt: query.at } }] }
        : { deletedAt: null },
      {
        $or: [
          {
            key: { $not: INDEX_KEY },
            locale: { $in: locales },
            ...(query.tags.length > 0 ? { tags: { $all: query.tags } } : {}),
          },
          // Folder metadata is the project's default locale's, always: a folder
          // is one thing whatever language it is being read in.
          { key: INDEX_KEY, locale: ctx.defaultLocale },
        ],
      },
    ]
    if (query.prefix !== '') {
      conditions.push({ key: { $gte: query.prefix, $lt: query.prefix + ABOVE_EVERY_KEY } })
    }
    // A folder the key may not read is left out whole, its `_index` with it, so
    // it is neither an item nor one of `folders`: one key range per folder,
    // beside the prefix's own. Limits do not nest, so the ranges never overlap.
    if (query.denied.length > 0) {
      conditions.push({
        $nor: query.denied.map((folder) => ({
          key: { $gte: folder, $lt: folder + ABOVE_EVERY_KEY },
        })),
      })
    }

    return this.documents
      .find({ $and: conditions })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        order: 1,
        tags: 1,
        schemaName: 1,
        boundSchema: 1,
        publishedVersionId: 1,
        currentVersionId: 1,
      })
      .lean<CandidateRow[]>()
      .exec()
  }

  /**
   * The rows that have a current version, with it — every draft included.
   *
   * `published()`'s twin, and a third of it: there is no interval to intersect
   * and no instant to intersect it with, so it is one `$in` over the pointers
   * the rows already carry. A row with no current version at all — created and
   * never saved, which the API does not produce — is simply absent, as a row
   * with nothing published is from `published()`.
   *
   * Everything downstream is unchanged: the locale collapse, the folder tree,
   * the `_index` settings and the schema binding all work on `LiveRow`s and do
   * not ask where the version came from. That is what makes a preview listing
   * the same navigation a reader will get once it is published.
   */
  private async current(rows: CandidateRow[]): Promise<LiveRow[]> {
    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    if (ids.length === 0) return []
    const versions = await this.versions.find({ _id: { $in: ids } }).exec()
    const byId = new Map(versions.map((version) => [String(version._id), version]))
    return rows.flatMap((row) => {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      return version ? [{ row, version }] : []
    })
  }

  /**
   * The rows that had something published at the instant, with that version.
   *
   * One query for the lot. "Now" is the pointer each row already carries, so it
   * is an `$in` over version ids; an instant is the publish timeline, so it is
   * an `$in` over document ids with the interval predicate — and the intervals
   * of one document never overlap, so at most one version comes back per row.
   */
  private async published(rows: CandidateRow[], at: Date | null): Promise<LiveRow[]> {
    if (rows.length === 0) return []

    if (!at) {
      const ids = rows
        .map((row) => row.publishedVersionId)
        .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
      if (ids.length === 0) return []
      const versions = await this.versions.find({ _id: { $in: ids } }).exec()
      const byId = new Map(versions.map((version) => [String(version._id), version]))
      return rows.flatMap((row) => {
        const version = row.publishedVersionId
          ? byId.get(String(row.publishedVersionId))
          : undefined
        return version ? [{ row, version }] : []
      })
    }

    const versions = await this.versions
      .find({
        documentId: { $in: rows.map((row) => row._id) },
        publishedAt: { $ne: null, $lte: at },
        $or: [{ unpublishedAt: null }, { unpublishedAt: { $gt: at } }],
      })
      .exec()
    const byDocument = new Map(versions.map((version) => [String(version.documentId), version]))
    return rows.flatMap((row) => {
      const version = byDocument.get(String(row._id))
      return version ? [{ row, version }] : []
    })
  }

  /**
   * One entry per key, at the requested depth.
   *
   * A key with a published version in the locale that was asked for is that
   * locale's; one without falls back to the default, exactly as a content read
   * does — otherwise a menu would list only the pages that happen to be
   * translated, and a half-translated site would have half a navigation.
   */
  private collapseLocales(live: LiveRow[], defaultLocale: string, query: ListQuery): LiveRow[] {
    const byKey = new Map<string, LiveRow>()
    for (const entry of live) {
      if (relativeDepth(entry.row.key, query.prefix) > query.depth) continue
      const chosen = byKey.get(entry.row.key)
      // The requested locale wins outright; the default only fills a gap.
      if (!chosen || (entry.row.locale === query.locale && chosen.row.locale === defaultLocale)) {
        byKey.set(entry.row.key, entry)
      }
    }
    return [...byKey.values()].sort(
      byOrderThen(
        (entry) => entry.row.order,
        (entry) => entry.row.key,
      ),
    )
  }

  /**
   * The folders between the prefix and the content, named by their `_index`.
   *
   * A folder appears because something live lives under it — at any depth, not
   * only within the one being listed: a folder whose only page is three levels
   * down is still a folder a reader has to be able to walk into. On a
   * published listing a folder holding nothing but drafts does not appear at
   * all, which is the whole point of building this from the live set rather
   * than from the rows; on a preview listing that set *is* the drafts, so the
   * folder appears where the editor expects it.
   */
  private foldersOf(
    content: LiveRow[],
    settingsByFolder: Map<string, FolderSettings>,
    query: ListQuery,
  ): DeliveryFolderView[] {
    const paths = new Set<string>()
    for (const entry of content) {
      for (const path of ancestorsUnder(entry.row.key, query.prefix, query.depth)) {
        paths.add(path)
      }
    }

    return [...paths]
      .map((path) => toFolderView(path, settingsByFolder.get(path) ?? null))
      .sort(
        byOrderThen(
          (folder) => folder.order,
          (folder) => folder.path,
        ),
      )
  }
}

/**
 * Every live `_index` in the scanned range, by the folder it configures — the
 * published one, or on a preview listing the current one.
 *
 * The default locale's, always: a folder is one thing whatever language it is
 * being read in. The key is slash-terminated — `docs/_index` configures
 * `docs/`, and the root's bare `_index` configures `''` — so a lookup by a
 * listing prefix and a lookup by an ancestor path are the same lookup.
 */
function settingsOf(live: LiveRow[], defaultLocale: string): Map<string, FolderSettings> {
  const byFolder = new Map<string, FolderSettings>()
  for (const entry of live) {
    if (entry.row.locale !== defaultLocale) continue
    // The one answer to "which folder does this `_index` configure", shared with
    // the write path's settings announcement so the two cannot disagree.
    const folder = indexFolderOf(entry.row.key)
    if (folder === null) continue
    byFolder.set(folder, parseFolderSettings(entry.version.content))
  }
  return byFolder
}

/** How many segments of `key` lie below `prefix`. `1` is a direct child. */
function relativeDepth(key: string, prefix: string): number {
  return key.slice(prefix.length).split('/').length
}

/**
 * The folders `key` sits in that are below `prefix`, no deeper than `depth`,
 * each slash-terminated. `('docs/a/b/c', 'docs/', 2)` gives
 * `['docs/a/', 'docs/a/b/']`.
 */
function ancestorsUnder(key: string, prefix: string, depth: number): string[] {
  const segments = key.slice(prefix.length).split('/')
  const folders: string[] = []
  for (let i = 1; i < segments.length && i <= depth; i++) {
    folders.push(prefix + segments.slice(0, i).join('/') + '/')
  }
  return folders
}
