import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import type { ContentContext } from '../documents/context'
import { DerivedFieldsService, type DerivableRow } from '../documents/derived-fields'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { EnvironmentsService } from '../environments/environments.service'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from '../import/import.events'
import { WebhooksOutbox } from '../webhooks/outbox'
import { MAX_SCOPE_DOCUMENTS, NO_SUCH_ENVIRONMENT } from './inputs'
import { Promotion, type PromotionDocument } from './schemas/promotion.schema'

/** How many documents one transaction of the copy carries (§6.2). */
export const CLONE_CHUNK = 500

/** The heading on every 422 the create route raises, cloned or not. */
const COULD_NOT_CREATE = 'Could not create the environment.'

/** What a second environment with this project's key is told. */
const DUPLICATE_KEY = 'This project already has an environment with that key.'

/** Thousands separated the way every other bound in this module separates them. */
function spaced(count: number): string {
  return count.toLocaleString('en-GB').replace(/,/g, ' ')
}

/** What a clone of an environment that is too large is told (§6.2). */
export function tooLargeToClone(key: string, count: number): string {
  return (
    `${key} holds ${spaced(count)} documents; a clone copies at most ${spaced(MAX_SCOPE_DOCUMENTS)}. ` +
    'Create the environment empty and promote it in scopes.'
  )
}

/**
 * What the copy awaits between chunks. A no-op everywhere but a test.
 *
 * A module-level hook with a setter rather than a flag read off `globalThis`:
 * the two suites that need it are testing *what is true while a chunk is in
 * flight* — that the environment is not listed, and that a second creation of
 * the same key makes the final insert collide — and neither can be observed
 * without stopping the copy in the middle. Typed, so a harness cannot install
 * something the service will not await, and reset to `null` by the suite that
 * set it.
 */
let clonePause: (() => Promise<void>) | null = null

export function setClonePause(hook: (() => Promise<void>) | null): void {
  clonePause = hook
}

/** Everything a clone needs of the request, minus the environment it is making. */
export type CloneContext = Omit<ContentContext, 'environment'>

/** What the create route asks for, once the source has been resolved. */
export type CloneInput = { key: string; name: string; includeDrafts: boolean }

/** The fields of a source document the copy reads, and nothing else. */
type SourceRow = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  searchable: boolean | null
  schemaName: string | null
  currentVersionId: Types.ObjectId | null
  publishedVersionId: Types.ObjectId | null
}

/** The fields of a source version the copy reads. */
type SourceVersion = {
  _id: Types.ObjectId
  number: number
  content: unknown
  contentHash: string
}

/**
 * A page that never splits a key across two chunks.
 *
 * Both passes are keyed on `key` alone, and both care about *all* the locales
 * of a key at once: the copy so a resumed read cannot skip the translations
 * that sorted after the boundary, and the derive because a key's binding comes
 * from its default-locale row (R7) — a translation whose default locale landed
 * in the previous chunk would otherwise be bound to nothing, which is a body
 * stored raw and delivered raw (§8.5).
 *
 * Trimming cannot empty a full page today: a key has at most
 * `MAX_SCOPE_LOCALES` locales, far below the chunk size. If it ever does —
 * `CLONE_CHUNK` lowered, or the locale cap raised past it — this **throws**
 * rather than handing back the untrimmed page. Returning it would look like
 * progress and would silently drop every locale of that key after the
 * boundary, which is content missing from a clone nobody is told about; a
 * failure here is compensated and reported.
 */
export function toKeyBoundary<T extends { key: string }>(chunk: T[], limit: number): T[] {
  if (chunk.length < limit) return chunk
  const last = chunk[chunk.length - 1].key
  const trimmed = chunk.filter((row) => row.key !== last)
  if (trimmed.length === 0) {
    throw new Error(
      `A clone chunk of ${limit} rows holds only "${last}": that key has at least as many ` +
        'locales as the chunk size, and resuming past it would skip the rest. Raise CLONE_CHUNK.',
    )
  }
  return trimmed
}

/**
 * Creating an environment as a copy of another (§6).
 *
 * Its own service rather than a branch in `EnvironmentsService`, for the reason
 * `EnvironmentDeletionService` is its own: this is the one thing in the
 * environments story that writes *content*, and keeping it in a class whose
 * name says so is what lets the rest of the module go on knowing nothing about
 * documents.
 *
 * **The environment row is inserted last.** Until that insert the environment
 * is not listed, `byKey` answers 404 and delivery has nothing to serve, so a
 * clone in progress is invisible rather than half-visible. Every row is written
 * under an ObjectId minted at the start, and any failure — a chunk, or the
 * duplicate key on that final insert — removes every row written under it.
 *
 * **Chunked, at 500 documents and their versions per transaction**, because one
 * transaction over forty thousand rows is past what a replica set will hold
 * open.
 *
 * **A clone is a copy, not a save.** No schema validation runs and no reference
 * target is checked: every body was accepted when it was saved on the source,
 * and validating twenty thousand documents would make a clone a validation run.
 * The five derived fields are recomputed rather than copied, in a second pass
 * over the whole environment once the last chunk has landed (R7).
 */
@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name)

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    // The row and its webhook row, written the way the plain create writes them.
    private readonly environmentsService: EnvironmentsService,
    private readonly derived: DerivedFieldsService,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * The environment `cloneFrom` named, or the 422 that says why not.
   *
   * A field error rather than a 404: `cloneFrom` is a field of the body the
   * dialog can place the sentence under, and the route it is on is creating
   * something else entirely. The same sentence `from` gets on compare and
   * promote, because it is the same mistake.
   */
  async resolveSource(projectId: string, from: string): Promise<EnvironmentDocument> {
    try {
      return await this.environmentsService.byKey(projectId, from)
    } catch (err) {
      // Only the 404 becomes the field error. A bare `catch` here would turn a
      // driver failure into "No such environment.", which is a sentence that
      // sends somebody looking for a typo in a key that is perfectly correct.
      if (!(err instanceof NotFoundException)) throw err
      throw new FieldValidationException({ cloneFrom: NO_SUCH_ENVIRONMENT }, COULD_NOT_CREATE)
    }
  }

  /** Whether this project already has an environment under this key. */
  private async keyIsTaken(projectId: Types.ObjectId, key: string): Promise<boolean> {
    return (await this.environments.countDocuments({ projectId, key }).exec()) > 0
  }

  async clone(
    ctx: CloneContext,
    source: EnvironmentDocument,
    input: CloneInput,
  ): Promise<EnvironmentDocument> {
    // The key, before anything is copied. The unique index at the end is still
    // what makes this safe — two clones racing on one key both pass this read —
    // but a key that is already taken is the one refusal that is knowable
    // before twenty thousand documents are written and then compensated away.
    // The sentence and the field are the index's own, so a caller cannot tell
    // which of the two refused it.
    if (await this.keyIsTaken(ctx.project._id, input.key)) {
      throw new FieldValidationException({ key: DUPLICATE_KEY }, COULD_NOT_CREATE)
    }

    const live = { projectId: ctx.project._id, envId: source._id, deletedAt: null }
    // A `countDocuments` rather than a walk that gives up part way: the refusal
    // is immediate, and the sentence can name the number somebody has to act on.
    const total = await this.documents.countDocuments(live).exec()
    if (total > MAX_SCOPE_DOCUMENTS) {
      throw new FieldValidationException(
        { cloneFrom: tooLargeToClone(source.key, total) },
        COULD_NOT_CREATE,
      )
    }

    const envId = new Types.ObjectId()
    const promotionId = new Types.ObjectId()
    const now = new Date()
    const actor = actorRef(ctx.actor)
    // Not saved until the very end; built here because the derive pass reads a
    // `ContentContext`, and the environment it is about is this one.
    const environment = new this.environments({
      _id: envId,
      projectId: ctx.project._id,
      key: input.key,
      name: input.name,
      isDefault: false,
    })
    const target: ContentContext = { ...ctx, environment }
    let written = 0
    let created: EnvironmentDocument

    try {
      // In key order, so a resumed read after a paused chunk is deterministic
      // and the invisibility of an unfinished clone can be observed.
      let after: string | null = null
      for (;;) {
        const page: SourceRow[] = await this.documents
          .find(after === null ? live : { ...live, key: { $gt: after } })
          .select({
            key: 1,
            locale: 1,
            type: 1,
            title: 1,
            order: 1,
            tags: 1,
            searchable: 1,
            schemaName: 1,
            currentVersionId: 1,
            publishedVersionId: 1,
          })
          .sort({ key: 1, locale: 1 })
          .limit(CLONE_CHUNK)
          .lean<SourceRow[]>()
          .exec()
        if (page.length === 0) break
        const chunk: SourceRow[] = toKeyBoundary(page, CLONE_CHUNK)
        written += await this.copyChunk(envId, source, chunk, {
          includeDrafts: input.includeDrafts,
          projectId: ctx.project._id,
          now,
          actor,
          promotionId,
        })
        after = chunk[chunk.length - 1].key
        await this.pause()
      }

      // The five derived fields, once the whole environment is there: a
      // folder's `defaultSchema` comes from an `_index` that may sort after the
      // document it binds, and a key's binding comes from its default-locale
      // row (R7).
      await this.deriveAll(target)

      // Last: the environment row and its record, in one transaction. A
      // duplicate key here aborts both and is caught below.
      created = await this.commitEnvironment(environment, source, {
        actor,
        now,
        promotionId,
        written,
      })
    } catch (err) {
      await this.compensate(envId)
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException({ key: DUPLICATE_KEY }, COULD_NOT_CREATE)
      }
      throw err
    }

    // Past the commit, and deliberately outside the `try` above: the
    // environment is live from the instant that transaction returned, and a
    // failure in the announcement is a stale cache and a search index that has
    // to be rebuilt — not a reason to delete a live environment's content.
    this.outbox.wake()
    // The whole environment arrived at once (R4): the delivery cache purges
    // it — a no-op on an empty one — and the search index drops and rebuilds
    // it behind the response. Without this a cloned environment serves
    // content nobody can find, and the index has no TTL to repair it.
    const event: DocumentsImportedEvent = {
      projectId: ctx.project._id.toString(),
      envId: envId.toString(),
      env: created.key,
      documents: written,
    }
    await this.events.emitAsync(DOCUMENTS_IMPORTED, event)
    return created
  }

  /**
   * One transaction of documents and the versions they point at.
   *
   * The published head becomes version 1 and, with `includeDrafts`, the current
   * head becomes version 2 when the two differ — which is what makes the
   * target's history read the way an editor expects rather than the way the
   * source's numbering happened to run. `review` is not copied (R7): a
   * translation reviewed against v3 of a source in another environment has not
   * been reviewed here. `previewUrl` is not copied either, and cannot be: it is
   * a field of the environment, never of a document (R15).
   */
  private async copyChunk(
    envId: Types.ObjectId,
    source: EnvironmentDocument,
    rows: SourceRow[],
    options: {
      includeDrafts: boolean
      projectId: Types.ObjectId
      now: Date
      actor: string
      promotionId: Types.ObjectId
    },
  ): Promise<number> {
    const wanted: Types.ObjectId[] = []
    for (const row of rows) {
      if (row.publishedVersionId) wanted.push(row.publishedVersionId)
      if (options.includeDrafts && row.currentVersionId) wanted.push(row.currentVersionId)
    }
    if (wanted.length === 0) return 0
    const loaded = await this.versions
      .find({ _id: { $in: wanted } })
      .select({ number: 1, content: 1, contentHash: 1 })
      .lean<SourceVersion[]>()
      .exec()
    const byId = new Map(loaded.map((version) => [version._id.toString(), version]))

    const session = await this.connection.startSession()
    let count = 0
    try {
      await session.withTransaction(async () => {
        // Reset, and the ids minted inside: `withTransaction` runs the callback
        // again on a transient error, and a second run must not reuse the ids
        // the aborted one wrote under.
        count = 0
        const documents: Record<string, unknown>[] = []
        const versions: Record<string, unknown>[] = []

        for (const row of rows) {
          const published = row.publishedVersionId
            ? (byId.get(row.publishedVersionId.toString()) ?? null)
            : null
          const current =
            options.includeDrafts && row.currentVersionId
              ? (byId.get(row.currentVersionId.toString()) ?? null)
              : null
          // Nothing anybody could read and no draft asked for: the document is
          // simply not in the clone (§6.1).
          if (published === null && current === null) continue

          const documentId = new Types.ObjectId()
          const message = `Cloned from ${source.key}`
          const originOf = (from: SourceVersion) => ({
            kind: 'clone' as const,
            fromEnvKey: source.key,
            fromVersion: from.number,
            promotionId: options.promotionId,
          })

          let number = 0
          let publishedVersionId: Types.ObjectId | null = null
          let currentVersionId: Types.ObjectId | null = null
          /** One version of the target, numbered from 1 whatever the source called it. */
          const append = (from: SourceVersion, publishedAt: Date | null): Types.ObjectId => {
            const id = new Types.ObjectId()
            number += 1
            versions.push({
              _id: id,
              documentId,
              projectId: options.projectId,
              envId,
              number,
              content: from.content,
              contentHash: from.contentHash,
              message,
              createdBy: options.actor,
              createdAt: options.now,
              publishedAt,
              origin: originOf(from),
            })
            return id
          }

          if (published !== null) {
            publishedVersionId = append(published, options.now)
            currentVersionId = publishedVersionId
          }
          // A second version only when the draft is a different row from the
          // published one: a document whose head *is* what is live gets one
          // version here rather than two identical ones.
          if (current !== null && (published === null || !current._id.equals(published._id))) {
            currentVersionId = append(current, null)
          }

          documents.push({
            _id: documentId,
            projectId: options.projectId,
            envId,
            key: row.key,
            locale: row.locale,
            type: row.type,
            title: row.title ?? null,
            order: row.order ?? 0,
            tags: row.tags ?? [],
            searchable: row.searchable ?? null,
            schemaName: row.schemaName ?? null,
            // The five derived fields are left at their defaults here and
            // written by the pass after the last chunk (R7).
            currentVersionId,
            publishedVersionId,
            // Never copied: a review is a fact about two rows in one
            // environment, and neither of them is here (R7).
            review: null,
            createdBy: options.actor,
            createdAt: options.now,
            updatedAt: options.now,
            deletedAt: null,
          })
          count += 1
        }

        if (documents.length === 0) return
        await this.versions.insertMany(versions, { session, ordered: true })
        await this.documents.insertMany(documents, { session, ordered: true })
      })
    } finally {
      await session.endSession()
    }
    return count
  }

  /**
   * `refs`, `publishedRefs`, `assets`, `preview` and `boundSchema`, over the
   * whole of what was copied.
   *
   * The import's own pass, shared (R7) — a clone runs no save, so nothing on
   * this path has derived any of them, and `boundSchema` is the load-bearing
   * one: a row bound to nothing is stored raw and delivered raw. Chunked like
   * the copy, and on the same key boundaries, because the binding of a key is
   * read from its default-locale row.
   */
  private async deriveAll(target: ContentContext): Promise<void> {
    const live = {
      projectId: target.project._id,
      envId: target.environment._id,
      deletedAt: null,
    }
    let after: string | null = null
    for (;;) {
      const page: SourceRow[] = await this.documents
        .find(after === null ? live : { ...live, key: { $gt: after } })
        .select({
          key: 1,
          locale: 1,
          type: 1,
          schemaName: 1,
          currentVersionId: 1,
          publishedVersionId: 1,
        })
        .sort({ key: 1, locale: 1 })
        .limit(CLONE_CHUNK)
        .lean<SourceRow[]>()
        .exec()
      if (page.length === 0) break
      const chunk: SourceRow[] = toKeyBoundary(page, CLONE_CHUNK)

      const wanted: Types.ObjectId[] = []
      for (const row of chunk) {
        if (row.currentVersionId) wanted.push(row.currentVersionId)
        if (row.publishedVersionId) wanted.push(row.publishedVersionId)
      }
      const loaded = await this.versions
        .find({ _id: { $in: wanted } })
        .select({ content: 1 })
        .lean<{ _id: Types.ObjectId; content: unknown }[]>()
        .exec()
      const bodyOf = new Map(loaded.map((version) => [version._id.toString(), version.content]))

      const rows: DerivableRow[] = chunk.map((row) => ({
        key: row.key,
        locale: row.locale,
        type: row.type,
        schemaName: row.schemaName ?? null,
        currentBody: row.currentVersionId
          ? (bodyOf.get(row.currentVersionId.toString()) ?? null)
          : null,
        publishedBody: row.publishedVersionId
          ? (bodyOf.get(row.publishedVersionId.toString()) ?? null)
          : null,
      }))

      const session = await this.connection.startSession()
      try {
        await session.withTransaction(async () => {
          await this.derived.deriveDerivedFields(session, target, rows)
        })
      } finally {
        await session.endSession()
      }
      after = chunk[chunk.length - 1].key
    }
  }

  /**
   * The environment, its webhook row and its record — one transaction, and the
   * last thing the clone does.
   *
   * The record is written here rather than beside the first chunk for the same
   * reason the environment row is: a committed clone has a record and an
   * aborted one has none (§3.1), and a record naming an environment that does
   * not exist would be a row the audit route could not render.
   */
  private async commitEnvironment(
    environment: EnvironmentDocument,
    source: EnvironmentDocument,
    options: {
      actor: string
      now: Date
      promotionId: Types.ObjectId
      written: number
    },
  ): Promise<EnvironmentDocument> {
    const session = await this.connection.startSession()
    try {
      let created: EnvironmentDocument | undefined
      await session.withTransaction(async () => {
        const row = await this.environmentsService.createInSession(session, {
          _id: environment._id,
          projectId: environment.projectId,
          key: environment.key,
          name: environment.name,
        })
        await this.promotions.create(
          [
            {
              _id: options.promotionId,
              projectId: row.projectId,
              kind: 'clone',
              fromEnvId: source._id,
              fromKey: source.key,
              toEnvId: row._id,
              toKey: row.key,
              actor: options.actor,
              at: options.now,
              // A clone names no folders: it is the whole environment.
              scope: null,
              publish: false,
              message: `Cloned from ${source.key}`,
              counts: {
                created: options.written,
                updated: 0,
                unchanged: 0,
                deleted: 0,
                notFound: 0,
                // A clone publishes nothing: it copies what was already live
                // on the source into an environment that had nothing at all.
                published: 0,
              },
              // Twenty thousand rows saying "created" would be a copy of the
              // environment; `counts.created` says how many there were (§3.1).
              entries: [],
            },
          ],
          { session, ordered: true },
        )
        created = row
      })
      if (!created) throw new Error('The clone transaction committed nothing.')
      return created
    } finally {
      await session.endSession()
    }
  }

  /**
   * The compensating delete, refused when the environment is actually there.
   *
   * `withTransaction` can throw on a commit whose outcome it could not read —
   * an unknown commit result, a stepdown — and that commit may well have
   * landed. Deleting by `envId` on that path would empty a live environment,
   * which is far worse than the failure being compensated. So the row is
   * looked up first, and anything but a clear "it is not there" leaves the
   * content alone: a clone whose rows outlive it is reported by `migrate`
   * (R10) and can be removed by hand, while content deleted from under a live
   * environment is gone.
   */
  private async compensate(envId: Types.ObjectId): Promise<void> {
    let landed: boolean
    try {
      landed = (await this.environments.exists({ _id: envId }).exec()) !== null
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(
        `Could not tell whether the environment ${envId.toString()} of a failed clone exists: ` +
          `${reason}. Its rows are left in place; \`migrate\` reports them.`,
      )
      return
    }
    if (landed) {
      this.logger.error(
        `A clone failed after its environment ${envId.toString()} had committed; its content is ` +
          'kept, because the environment is live.',
      )
      return
    }
    await this.removeEverything(envId)
  }

  /**
   * Every row written under the provisional id, removed.
   *
   * The delete `compensate` above decides to make, and the only cleanup there
   * is (R10): nothing sweeps orphaned content, because nothing has to — this
   * runs on every failure that left no environment behind, and `migrate.ts`
   * warns about what it finds if it did not get to run. Logged rather than
   * thrown: the caller is already being told why the clone failed, and
   * replacing that sentence with this one would hide it.
   */
  private async removeEverything(envId: Types.ObjectId): Promise<void> {
    try {
      await this.versions.deleteMany({ envId }).exec()
      await this.documents.deleteMany({ envId }).exec()
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(
        `Could not remove the rows of a failed clone under ${envId.toString()}: ${reason}. ` +
          'They belong to no environment; `migrate` reports them.',
      )
    }
  }

  /** The hook a test installs, awaited between chunks and nothing otherwise. */
  private async pause(): Promise<void> {
    if (clonePause) await clonePause()
  }
}
