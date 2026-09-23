import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, QueryFilter } from 'mongoose'
import type { ContentContext } from '../documents/context'
import { ABOVE_EVERY_KEY } from '../documents/key.util'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import type { ComparePosition, HeadFacts } from '../promotion/compare'
import type { RemoteEntry } from './classify'
import type { SyncScope } from './inputs'

/**
 * The read side of the CLI's compare: what the server currently holds.
 *
 * Separate from `DocumentsQueryService` because it answers a different
 * question. A listing is a page of documents for a person to look at, so it
 * pages and hides folder metadata; this is the state of a whole subtree for a
 * program to reconcile against, so it does neither.
 */
@Injectable()
export class SyncQueryService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
  ) {}

  /**
   * Every non-deleted document the scope covers, with the number and hash of
   * its current version.
   *
   * Two queries whatever the subtree holds: the rows in one range scan and
   * their current versions in one `$in`. A compare of a thousand documents is
   * the *normal* case for a CLI, so a per-document read here would make
   * `quillet status` slower than the push it precedes.
   *
   * Folder `_index` documents are included, unlike in a dashboard listing: they
   * are files in the working copy like any other, and a compare that hid them
   * would report every `_index` the client holds as new and never restore one
   * that had been deleted locally.
   *
   * A row with no version at all — only reachable if a write failed halfway —
   * is left out: there is nothing for the client to compare against, and
   * calling it new-local is the honest answer.
   */
  async remoteUnder(ctx: ContentContext, scope: SyncScope[]): Promise<RemoteEntry[]> {
    const filter = this.scopeFilter(ctx, scope)

    const rows = await this.documents
      .find(filter)
      .select({ key: 1, locale: 1, currentVersionId: 1 })
      // Ordered so a `missing-local` report reads as a tree rather than as
      // whatever order the index happened to hand back.
      .sort({ key: 1, locale: 1 })
      .lean()
      .exec()

    const versionIds = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is NonNullable<typeof id> => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ number: 1, contentHash: 1 })
          .lean()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    const entries: RemoteEntry[] = []
    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (!version) continue
      entries.push({
        key: row.key,
        locale: row.locale,
        version: version.number,
        hash: version.contentHash,
      })
    }
    return entries
  }

  /**
   * The `$or` a scope turns into: one branch per entry, the key range of its
   * prefix narrowed by its locales.
   *
   * A branch with neither is the whole environment, and then the `$or` is
   * dropped rather than written as a tautology Mongo would scan for.
   *
   * Extracted rather than copied into `headsUnder`: the compare's report and
   * the CLI's must cover exactly the same rows, and two builders that agree on
   * the day they are written are two builders that will one day disagree about
   * a trailing slash.
   */
  private scopeFilter(ctx: ContentContext, scope: SyncScope[]): QueryFilter<DocumentDocument> {
    const filter: QueryFilter<DocumentDocument> = {
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
    }
    const branches = scope.map((entry) => {
      const branch: QueryFilter<DocumentDocument> = {}
      if (entry.prefix !== '')
        branch.key = { $gte: entry.prefix, $lt: entry.prefix + ABOVE_EVERY_KEY }
      if (entry.locales) branch.locale = { $in: entry.locales }
      return branch
    })
    if (!branches.some((branch) => Object.keys(branch).length === 0)) filter.$or = branches
    return filter
  }

  /**
   * How many live documents a scope covers, without reading any of them.
   *
   * A `countDocuments` on the same filter, so the 20 000 bound of §4.5 is
   * answered immediately rather than by draining the thing it is refusing.
   *
   * **Rows, not heads** — deliberately not narrowed on `currentVersionId` the
   * way `headsUnder` is. The bound is a guard on what a compare would *cost*,
   * and the cost is the range scan: a subtree of 25 000 rows is 25 000 rows to
   * walk whether or not five thousand of them have a current version. Counting
   * only the heads would let a scope that is expensive to read past a bound
   * that exists to refuse it, and it would make the count disagree with §11's
   * seeded case, which is 20 001 versionless rows for exactly this reason.
   *
   * The consequence, stated so nobody reads the number as a row count of the
   * report: a scope can be refused for rows the table would not have drawn.
   * That is the same direction the bound errs in everywhere else — it refuses
   * early rather than late.
   */
  async countUnder(ctx: ContentContext, scope: SyncScope[]): Promise<number> {
    return this.documents.countDocuments(this.scopeFilter(ctx, scope)).exec()
  }

  /**
   * Which of these keys this environment holds live, with a current version.
   *
   * One `$in` for a whole page of a report rather than a query per row, and
   * asked of the **whole** environment rather than of the scope: §4.2's
   * `missingRefs` is "neither live in the target nor under a prefix of the
   * scope", and a component the target already holds outside the folders being
   * compared is answerable. Calling it dangling would send somebody to promote
   * a document that is already there.
   *
   * Keys rather than `key@locale`: a reference names a key, and the fallback
   * to the default locale is what decides which row answers it.
   */
  async liveKeysAmong(ctx: ContentContext, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set()
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: { $in: keys },
        deletedAt: null,
        currentVersionId: { $ne: null },
      })
      .select({ key: 1 })
      .lean()
      .exec()
    return new Set(rows.map((row) => row.key))
  }

  /**
   * One page of an environment's heads, with everything a compare shows.
   *
   * `remoteUnder`'s sibling rather than an option on it: the CLI wants the
   * whole subtree with two fields per row and no paging, and the dashboard
   * wants five hundred rows with the metadata and the refs. One method serving
   * both would carry a projection flag through every caller to save a query
   * neither of them makes twice.
   *
   * Keyset on `(key, locale)` and `limit + 1` rows, so the caller learns
   * whether there is another page without a second count. The versions are one
   * `$in`, as they are for `remoteUnder`: a page is two range scans and two
   * `$in`s, whatever the subtree holds.
   *
   * A row with no current version is absent by §4.3 and is excluded **in the
   * query**, not after it: dropped in the loop it would still have spent a
   * slot of `limit + 1`, and a drop landing on the probe row would have ended
   * the drain with rows left unread. What the loop can still drop is a
   * `currentVersionId` pointing at a version that is gone — a corrupt row, not
   * a state this codebase writes — and such a row makes this page short by
   * one. That is accepted rather than over-fetched against: over-fetching
   * would only move the boundary, and the honest repair for a dangling
   * pointer is the migration's orphan warning, not a wider `limit`.
   */
  async headsUnder(
    ctx: ContentContext,
    scope: SyncScope[],
    page: { after: ComparePosition | null; limit: number },
  ): Promise<HeadFacts[]> {
    const filter = this.scopeFilter(ctx, scope)
    filter.currentVersionId = { $ne: null }
    if (page.after) {
      // The keyset: everything strictly after `(key, locale)` in the sort order
      // the report reads in. `$and` rather than merging into `filter`, which
      // may already carry an `$or` for the scope.
      filter.$and = [
        {
          $or: [
            { key: { $gt: page.after.key } },
            { key: page.after.key, locale: { $gt: page.after.locale } },
          ],
        },
      ]
    }

    const rows = await this.documents
      .find(filter)
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        order: 1,
        tags: 1,
        searchable: 1,
        schemaName: 1,
        refs: 1,
        currentVersionId: 1,
      })
      .sort({ key: 1, locale: 1 })
      .limit(page.limit + 1)
      .lean()
      .exec()

    const versionIds = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is NonNullable<typeof id> => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ number: 1, contentHash: 1 })
          .lean()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    const heads: HeadFacts[] = []
    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      // Only a dangling `currentVersionId` reaches here — the null case is in
      // the filter above. Absent by §4.3's own definition either way, the same
      // three cases `headsOf` folds into nothing.
      if (!version) continue
      heads.push({
        key: row.key,
        locale: row.locale,
        type: row.type,
        title: row.title ?? null,
        order: row.order ?? 0,
        tags: row.tags ?? [],
        searchable: row.searchable ?? null,
        schemaName: row.schemaName ?? null,
        refs: row.refs ?? [],
        version: version.number,
        hash: version.contentHash,
      })
    }
    return heads
  }
}
