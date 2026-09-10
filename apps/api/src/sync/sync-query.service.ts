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
    const filter: QueryFilter<DocumentDocument> = {
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
    }
    // One `$or` branch per scope entry: the key range of its prefix (none for
    // `''`, which is every key) narrowed by its locales (none when unnamed).
    // A branch with neither is the whole environment, and then the `$or` is
    // dropped rather than written as a tautology Mongo would scan for.
    const branches = scope.map((entry) => {
      const branch: QueryFilter<DocumentDocument> = {}
      if (entry.prefix !== '')
        branch.key = { $gte: entry.prefix, $lt: entry.prefix + ABOVE_EVERY_KEY }
      if (entry.locales) branch.locale = { $in: entry.locales }
      return branch
    })
    if (!branches.some((branch) => Object.keys(branch).length === 0)) filter.$or = branches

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
}
