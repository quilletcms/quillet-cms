import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection } from '@nestjs/mongoose'
import type { ClientSession, Connection } from 'mongoose'
import { BaseMismatchException, type BaseConflict } from '../common/errors/base-mismatch'
import { FieldValidationException, type FieldErrors } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import type { ContentContext } from '../documents/context'
import {
  announceSchema,
  announceSearchable,
  announceSettings,
  DocumentsService,
  isLostRace,
  MAX_ATTEMPTS,
  prepareWrite,
  type LocaleBases,
  type PreparedWrite,
} from '../documents/documents.service'
import {
  FoldersService,
  FOLDER_DEFAULTS,
  type EffectiveFolderSettings,
} from '../documents/folders.service'
import { parseRequestKey, resolveLocale } from '../documents/inputs'
import { identityOf, type ParsedKey } from '../documents/key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { checkMayWriteAll } from '../documents/sync-source'
import { newSchemaBatchCache, type SchemaBatchCache } from '../schemas/schemas.service'
import type { ContentItem, DeletedItem } from '../webhooks/events'
import { WebhooksOutbox } from '../webhooks/outbox'
import { classify, type DiffStatus, type LocalEntry, type RemoteEntry } from './classify'
import {
  assertBatchSize,
  collectFields,
  COULD_NOT_DIFF,
  COULD_NOT_PUSH,
  DUPLICATE_ENTRY,
  inScope,
  OUTSIDE_LOCALES,
  OUTSIDE_PREFIXES,
  parseScope,
  reindexed,
  underAnyPrefix,
  type BulkInput,
  type DiffInput,
  type SyncScope,
} from './inputs'
import { SyncQueryService } from './sync-query.service'

/** What a compare says about one document. */
export type DiffResult = {
  key: string
  locale: string
  status: DiffStatus
  /** The version the server holds, or `null` when it holds nothing. */
  remoteVersion: number | null
  /** The hash of that version, or `null` when there is none. */
  remoteHash: string | null
}

/**
 * What a push did to one document.
 *
 * `unchanged` is a real answer rather than a no-op worth hiding: a CLI pushing
 * a whole checkout has to be able to tell "this file is already what you have"
 * apart from "this file was saved", or every `quillet push` would look like it
 * rewrote the entire project.
 */
export const BULK_STATUSES = ['created', 'updated', 'unchanged', 'deleted', 'not-found'] as const

export type BulkStatus = (typeof BULK_STATUSES)[number]

export type BulkResult = {
  key: string
  locale: string
  status: BulkStatus
  /** The version the document holds now, or `null` for a key serving nothing. */
  version: number | null
}

/**
 * The head an entry claims it is changing, as `assertBases` reads it: a hash to
 * match, `null` for "nothing must be here", `undefined` for "do not check".
 */
type Base = string | null | undefined

/**
 * One write of a push: a prepared write, the base its entry named, and where
 * in the request it came from.
 *
 * The index is carried rather than derived from the loop, because the writes
 * are no longer applied in the order they arrived — `_index` entries go first —
 * and `documents.N` has to keep naming the entry the caller sent.
 */
type BatchWrite = PreparedWrite & { base: Base; index: number }

/** One deletion, with its key parsed, its locale settled and its base named. */
type PreparedDeletion = { parsed: ParsedKey; locale: string; base: Base }

/** The folder settings of a whole batch, read once before it is applied. */
type FolderSettingsByKey = Map<string, EffectiveFolderSettings>

/**
 * One applied write: what the caller is told, and the one thing only the
 * announcement needs.
 *
 * `revived` is not on `BulkResult` because it is not part of the contract — a
 * push reports a revive as `updated`, which is what a lock file has to record
 * — but it is the difference between a write a reader can see and one they
 * cannot, so `announce` cannot do its job without it.
 */
type AppliedWrite = {
  result: BulkResult
  revived: boolean
  /** Whether this write moved the row's own `searchable` — the search index's business alone. */
  searchableMoved: boolean
  /** What a `content.published` row says about this revive, or `null` (§4.2). */
  revivedItem: ContentItem | null
}

/**
 * A 403 that names every entry it refused.
 *
 * `ForbiddenException` carries one message, which is the right shape for one
 * document and the wrong shape for a batch: a CLI told about the first of six
 * folders it may not write would need six pushes to learn what its checkout is
 * actually blocked on. The body is the `fields` map the dashboard already
 * renders, keyed by document key rather than by form field.
 */
class BatchForbiddenException extends HttpException {
  constructor(fields: FieldErrors, message: string) {
    // `batch_forbidden`, not `forbidden`: two different answers share 403 here
    // — a guard turning the actor away outright, and this one refusing named
    // documents — and a client that has to tell them apart cannot do it by
    // status. One code per envelope is the whole contract.
    super({ error: 'batch_forbidden', message, fields }, HttpStatus.FORBIDDEN)
  }
}

/** The heading a 403 from a push carries, above the per-key reasons. */
const REFUSED = 'Some of these documents are in folders this actor may not change.'

/** What a caller is told when a push lost the race every time it tried. */
const PUSH_RACE_LOST = 'Another writer changed these documents; retry the push.'

/**
 * The two things the CLI needs that the dashboard does not: a comparison, and a
 * batch.
 *
 * Both exist because a working copy is a *set* of files. Asking about them one
 * at a time would be a round trip per document, and pushing them one at a time
 * would leave a half-applied commit behind the moment one of them was refused —
 * so the compare is answered in a fixed number of queries and the push is one
 * transaction.
 */
@Injectable()
export class SyncService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly documents: DocumentsService,
    private readonly folders: FoldersService,
    private readonly queries: SyncQueryService,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * Which way each document has moved since the client last synced.
   *
   * Reads and nothing else. It is the call a CLI makes before it decides what
   * to do, and a compare with a side effect would mean `quillet status`
   * changing the thing it is reporting on.
   *
   * The client's list and the server's are both needed in full: a document only
   * the server has is a `missing-local` the client can restore, and a document
   * only the client has is a `new-local` it can push. That is why the scope is
   * part of the request — it is the client's statement of which part of the
   * tree it is responsible for, folder by folder and locale by locale, and
   * without it "absent locally" would be indistinguishable from "not mine".
   */
  async diff(ctx: ContentContext, input: DiffInput): Promise<DiffResult[]> {
    const scope = parseScope(ctx.project, input.scope, COULD_NOT_DIFF)
    const locals = this.prepareLocals(ctx, scope, input.documents)

    const remote = await this.queries.remoteUnder(ctx, scope)
    const byIdentity = new Map(
      remote.map((entry) => [identityOf(entry.key, entry.locale), entry] as const),
    )

    const results: DiffResult[] = locals.map((local) => {
      const found = byIdentity.get(identityOf(local.key, local.locale)) ?? null
      return {
        key: local.key,
        locale: local.locale,
        status: classify(local, found),
        remoteVersion: found?.version ?? null,
        remoteHash: found?.hash ?? null,
      }
    })

    // Everything the server has that the client did not mention. Reported only
    // within the scope, because that is the only part of the tree the client
    // has claimed to be a complete picture of.
    const sent = new Set(locals.map((local) => identityOf(local.key, local.locale)))
    for (const entry of remote) {
      if (sent.has(identityOf(entry.key, entry.locale))) continue
      results.push(this.missing(entry))
    }
    return results
  }

  /**
   * Applies a whole batch, or none of it.
   *
   * Four stages, in this order, because each one exists to stop the next from
   * being half-done:
   *
   * 1. Every entry is validated — key grammar, locale, body against type — and
   *    *all* the failures are reported together. These are the mistakes a
   *    caller fixes in a file, and hearing about them one push at a time is the
   *    slowest possible way to fix a checkout.
   * 2. Folder policy is checked for the whole set, writes and deletions alike,
   *    and every refusal is reported together. Before the transaction opens, so
   *    a batch the actor may not apply changes nothing at all.
   * 3. The writes and then the deletions, in one transaction. Deletions last
   *    because a batch that both writes and deletes the same key is saying the
   *    file is gone.
   * 4. Nothing is published. A push produces drafts, and what a site serves
   *    stays a separate decision somebody makes on purpose.
   */
  async bulk(ctx: ContentContext, input: BulkInput): Promise<BulkResult[]> {
    assertBatchSize(input)
    const scope = input.scope ? parseScope(ctx.project, input.scope, COULD_NOT_PUSH) : null
    const { writes, deletions } = this.prepareBatch(ctx, input, scope)

    // One folder read for the whole batch, and the settings it produces are
    // handed to each write — a folder shared by two hundred documents is read
    // once, outside the transaction, rather than twice per document inside it.
    const keys = [...writes.map((write) => write.parsed), ...deletions.map((del) => del.parsed)]
    const { settings, refused } = await checkMayWriteAll(this.folders, ctx, keys)
    if (Object.keys(refused).length > 0) throw new BatchForbiddenException(refused, REFUSED)

    // The same bounded loop a single write has, and for the same reason. The
    // driver's `withTransaction` retries a `WriteConflict` on its own, but two
    // writers appending to one document collide on the unique
    // `(documentId, number)` index instead — a duplicate key, which carries no
    // `TransientTransactionError` label and comes straight back out. A push is
    // the most collision-prone call in the API (a long transaction over up to
    // five hundred keys, and CI and a person pushing the same tree), so losing
    // one of five hundred documents must not turn the whole batch into a 500.
    for (let attempt = 1; ; attempt++) {
      try {
        // One cache per attempt, not per batch: a retry re-runs the whole
        // transaction against a tree somebody else has moved, so it has to ask
        // the questions again.
        const { results, revived, searchableMoved, enqueued } = await this.applyBatch(
          ctx,
          writes,
          deletions,
          settings,
          newSchemaBatchCache(),
        )
        // After the commit, beside the events. Every row this push wrote — the
        // revives' and the deletions' — is counted in `enqueued`.
        if (enqueued > 0) this.outbox.wake()
        await this.announce(ctx, results, revived, searchableMoved)
        return results
      } catch (err) {
        if (!isLostRace(err)) throw err
        if (attempt < MAX_ATTEMPTS) continue
        throw new WriteConflictException(PUSH_RACE_LOST)
      }
    }
  }

  /**
   * What a committed batch tells the rest of the process, which is: the
   * deletions, and nothing else.
   *
   * A push produces *drafts* — no write in it changes what is published, so a
   * write raises nothing and a cache has nothing to forget. A deletion is the
   * opposite: it takes a document out of delivery whether or not it was live,
   * exactly as an unpublish does, and is the one thing here a reader can see.
   *
   * The four exceptions are a revive, a folder's `_index`, a schema document
   * and a moved `searchable`. A write to a deleted key puts a published document back into
   * delivery without publishing anything, so it announces itself the way the
   * delete did. The
   * `_index`'s `defaultSchema` is read from the draft on every surface (design
   * §3.1), so pushing one does change what a delivery listing reports even
   * though nothing was published; a schema written or deleted here is a rule
   * every compiled validator in this process was built from.
   *
   * After `applyBatch` has returned, so after the transaction has committed —
   * a listener invalidating a cache for an aborted batch would cause a re-read
   * of content that never changed, and one that *wrote* would be acting on a
   * fact the database rejected. Awaited one at a time, like a publish, so the
   * 200 is already a promise that the cache has forgotten them.
   */
  private async announce(
    ctx: ContentContext,
    results: BulkResult[],
    revived: Set<string>,
    searchableMoved: Set<string>,
  ): Promise<void> {
    for (const result of results) {
      // The fourth exception, and the only one that is not about what is
      // served: a push may turn `searchable` off on a page that is live, and
      // nothing else here would say so.
      //
      // Ahead of the status branches and raised for *every* status, which is
      // the whole of the difference: `unchanged` is a statement about the
      // body — `appended` is a hash compare — so re-pushing an identical body
      // with `searchable: false` reports `unchanged` and has still moved the
      // flag. The set is what decides, and the helper returns at once for a
      // key that is not in it.
      await announceSearchable(
        this.events,
        ctx,
        result.key,
        result.locale,
        searchableMoved.has(identityOf(result.key, result.locale)),
      )
      if (result.status === 'created' || result.status === 'updated') {
        await announceSchema(this.events, ctx, result.key)
        await announceSettings(this.events, ctx, result.key, true)
        // The third exception, and the one a status cannot express: a write to
        // a key somebody had deleted leaves `publishedVersionId` alone, so the
        // document is live again the moment this commits — a publish as far as
        // a reader is concerned. `created` and `updated` cannot raise it
        // unconditionally: an ordinary draft write changes nothing a reader
        // can see, and retiring every listing of the environment for each one
        // would make a push of five hundred drafts five hundred invalidations.
        if (revived.has(identityOf(result.key, result.locale))) {
          await this.emitPublishChanged(ctx, result)
        }
        continue
      }
      if (result.status !== 'deleted') continue
      // A deleted schema is a rule the environment no longer has, exactly as a
      // written one is a rule it has just gained.
      await announceSchema(this.events, ctx, result.key)
      await this.emitPublishChanged(ctx, result)
    }
  }

  /** The event that says what this environment serves for a key has moved. */
  private async emitPublishChanged(ctx: ContentContext, result: BulkResult): Promise<void> {
    const event: PublishChangedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      key: result.key,
      locale: result.locale,
    }
    await this.events.emitAsync(PUBLISH_CHANGED, event)
  }

  /**
   * One attempt at the batch: a fresh session, one transaction, all of it.
   *
   * A new session per attempt rather than a reused one, exactly as a single
   * write does — a session that has already ended a transaction is not the
   * thing to start the next one with.
   *
   * `schemas` is to the schema questions what `settings` is to the folder ones:
   * a push of five hundred documents in one folder asks which schema names
   * exist, and what `hero` compiles to, once rather than five hundred times.
   *
   * `settings` is what `checkMayWriteAll` read before the transaction opened,
   * and it stays the answer to the *policy* question — the whole set is checked
   * up front, so a batch the actor may not apply changes nothing. The *binding*
   * question is re-asked in the session once this batch's `_index` entries have
   * landed: that is the half `settings` can be a version behind on.
   */
  private async applyBatch(
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
    settings: FolderSettingsByKey,
    schemas: SchemaBatchCache,
  ): Promise<{
    results: BulkResult[]
    revived: Set<string>
    searchableMoved: Set<string>
    enqueued: number
  }> {
    const session = await this.connection.startSession()
    let results: BulkResult[] = []
    let revived = new Set<string>()
    let searchableMoved = new Set<string>()
    let revivedItems: ContentItem[] = []
    let deleted: DeletedItem[] = []
    let enqueued = 0
    try {
      await session.withTransaction(async () => {
        // Reset rather than appended to: `withTransaction` runs the callback
        // again on a transient error — a write conflict inside a transaction is
        // one — and a second run must not report the first one's results twice,
        // nor write its rows twice.
        const now = new Date()
        results = []
        revived = new Set()
        searchableMoved = new Set()
        revivedItems = []
        deleted = []
        enqueued = 0
        await this.assertBases(session, ctx, writes, deletions)

        // A folder's `_index` first, and every other write after it. Setting a
        // folder's `defaultSchema` and filling the folder is one `quillet push`
        // — the ordinary CLI shape — and the documents in it have to be
        // measured against the default that same push is establishing. The
        // reverse matters as much: a push that *removes* a `defaultSchema` and
        // rewrites the documents under it would otherwise be refused by a
        // schema it has just taken away.
        //
        // The default locale before every locale that falls back to it, and
        // *within each group*, for the same reason. A translation is measured
        // against the body a reader will get — this locale's fields over the
        // default locale's (§4.9) — and that read happens in the session, so
        // arrival order would otherwise decide whether `landing/hero@de` merged
        // over the `en` this push is establishing or the one it started from. A
        // caller walking `content/<locale>/` alphabetically sends `de` first,
        // which is exactly the order that would refuse a valid push. The
        // `_index` entries need it as much as anything else does: a folder's
        // `defaultSchema` is deliberately not inherited by the `_index` itself
        // (`folders.service.ts`), so a translated `_index` naming its own
        // schema is measured against a merge like every other translation.
        const defaultFirst = (group: BatchWrite[]): BatchWrite[] => [
          ...group.filter((write) => write.locale === ctx.project.defaultLocale),
          ...group.filter((write) => write.locale !== ctx.project.defaultLocale),
        ]
        const indexes = defaultFirst(writes.filter((write) => write.parsed.isIndex))
        const rest = defaultFirst(writes.filter((write) => !write.parsed.isIndex))

        // Every default-locale body a translation of this push could fall back
        // to, read once and before any of it is applied: the map starts as the
        // environment stands, and `writeInSession` keeps it current as each
        // default-locale entry lands — which is what makes the ordering above
        // do anything.
        const bases = await this.documents.currentBases(
          session,
          ctx,
          [...indexes, ...rest]
            .filter((write) => write.locale !== ctx.project.defaultLocale)
            .map((write) => write.parsed.key),
        )

        // Filled by request index, so applying them out of order does not
        // reorder what the caller is told — nor the items of the push's
        // `content.published` row, which a consumer reads in request order.
        const written = new Array<BulkResult>(writes.length)
        const revivedAt = new Array<ContentItem | null>(writes.length).fill(null)
        /** Records one applied write in each of the places it belongs. */
        const record = (write: BatchWrite, applied: AppliedWrite): void => {
          written[write.index] = applied.result
          if (applied.revived) revived.add(identityOf(write.parsed.key, write.locale))
          if (applied.searchableMoved) {
            searchableMoved.add(identityOf(write.parsed.key, write.locale))
          }
          revivedAt[write.index] = applied.revivedItem
        }
        for (const write of indexes) {
          record(write, await this.applyWrite(session, ctx, write, settings, schemas, bases))
        }

        // Re-read *inside* the transaction, and only when this batch has
        // actually written a folder index: `settings` was read before the
        // transaction opened, which is right for the policy question and a
        // version behind for the binding one.
        const binding =
          indexes.length > 0 ? await this.bindingSettings(session, ctx, rest, deletions) : settings

        for (const write of rest) {
          record(write, await this.applyWrite(session, ctx, write, binding, schemas, bases))
        }
        results.push(...written)
        revivedItems = revivedAt.filter((item): item is ContentItem => item !== null)
        // Every deletion of the batch, guarded together and before any of them
        // is applied: a push is one decision, so a component still in use
        // refuses the whole thing with every referrer named — the shape a
        // stale base already has. After the writes rather than beside
        // `assertBases`, and reading in the session, because the ordinary way
        // to remove a component is to stop using it in the same push: the
        // edits above are what the guard has to be looking at.
        await this.documents.assertDeletableAll(
          session,
          ctx,
          deletions.map((deletion) => ({ key: deletion.parsed.key, locale: deletion.locale })),
        )
        for (const deletion of deletions) {
          const applied = await this.applyDeletion(session, ctx, deletion, binding)
          results.push(applied.result)
          if (applied.deleted) deleted.push(applied.deleted)
        }
        // One row per kind for the whole push (§4.2): a push reviving two
        // hundred keys is one event to a consumer, and so is one removing five
        // hundred files. After the last write, and sharing the push's `now`.
        if (revivedItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.published',
            occurredAt: now,
            data: { items: revivedItems },
          })
        }
        if (deleted.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.deleted',
            occurredAt: now,
            data: { items: deleted },
          })
        }
      })
    } finally {
      await session.endSession()
    }
    return { results, revived, searchableMoved, enqueued }
  }

  /**
   * Every entry that named a base, checked against the head it will be applied
   * to — inside the transaction, so the check and the write see one snapshot.
   *
   * One mismatch refuses the whole batch: a push is one change to the working
   * copy, and half of it landing is the state the lock file can least describe.
   * Every entry is checked before any of them is refused, so a checkout that
   * has fallen behind on six files learns about six in one pull.
   */
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
  ): Promise<void> {
    const entries = [
      ...writes.map((write) => ({ key: write.parsed.key, locale: write.locale, base: write.base })),
      ...deletions.map((del) => ({ key: del.parsed.key, locale: del.locale, base: del.base })),
      // No base is a push that made no claim about the server — `--force`, or a
      // client with no lock file — and there is nothing to be stale about, so
      // those entries are not even read.
    ].filter((entry) => entry.base !== undefined)
    if (entries.length === 0) return

    const heads = await this.documents.headsOf(session, ctx, entries)

    const conflicts: BaseConflict[] = []
    for (const entry of entries) {
      const head = heads.get(identityOf(entry.key, entry.locale)) ?? null
      const matches = entry.base === null ? head === null : head?.hash === entry.base
      if (matches) continue
      conflicts.push({
        key: entry.key,
        locale: entry.locale,
        remoteVersion: head?.version ?? null,
        remoteHash: head?.hash ?? null,
      })
    }
    // Not a lost race, so the retry loop rethrows it untouched and
    // `withTransaction` aborts: nothing the batch had written survives.
    if (conflicts.length > 0) throw new BaseMismatchException(conflicts)
  }

  /**
   * The folder settings the *bindings* of this batch are resolved from.
   *
   * Read in the session, after the batch's `_index` entries have been applied,
   * so a document is measured against the default its own push established.
   * The policy question — may this actor write here at all — is settled
   * separately and earlier, by `checkMayWriteAll` before the transaction opens:
   * a `syncSource` is a statement about the folder rather than part of the
   * change being made to it, and a batch the actor may not apply has to be
   * refused before anything is written. So these settings reach
   * `writeInSession` as its `checked` argument, which is the caller saying the
   * policy has already been enforced.
   */
  private async bindingSettings(
    session: ClientSession,
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
  ): Promise<FolderSettingsByKey> {
    const keys = [
      ...writes.map((write) => write.parsed.key),
      ...deletions.map((deletion) => deletion.parsed.key),
    ]
    if (keys.length === 0) return new Map()
    return this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      keys,
      ctx.project.defaultLocale,
      'current',
      session,
    )
  }

  /** One document of a push, with the entry it came from named in any 422. */
  private async applyWrite(
    session: ClientSession,
    ctx: ContentContext,
    write: BatchWrite,
    settings: FolderSettingsByKey,
    schemas: SchemaBatchCache,
    bases?: LocaleBases,
  ): Promise<AppliedWrite> {
    try {
      const outcome = await this.documents.writeInSession(
        session,
        ctx,
        write,
        settings.get(write.parsed.key) ?? FOLDER_DEFAULTS,
        schemas,
        bases,
      )
      return {
        result: {
          key: write.parsed.key,
          locale: write.locale,
          // A document whose body has not changed still has a version, and
          // that number is what the client writes back into `quillet.lock`. A
          // revive is `updated` rather than `unchanged`: the bytes are the
          // same and the key is serving again, and a CLI told `unchanged`
          // would write nothing down about a change it had just made.
          status: outcome.created
            ? 'created'
            : outcome.appended || outcome.revived
              ? 'updated'
              : 'unchanged',
          version: outcome.view.version,
        },
        revived: outcome.revived,
        searchableMoved: outcome.searchableMoved,
        revivedItem: outcome.revivedItem,
      }
    } catch (err) {
      // A type conflict is only knowable once the document has been read, so it
      // surfaces here rather than in the validation pass. It still has to name
      // the entry that caused it.
      throw reindexed(err, `documents.${write.index}`, COULD_NOT_PUSH)
    }
  }

  /** One deletion of a push. A key that names nothing is an answer, not an error. */
  private async applyDeletion(
    session: ClientSession,
    ctx: ContentContext,
    deletion: PreparedDeletion,
    settings: FolderSettingsByKey,
  ): Promise<{ result: BulkResult; deleted: DeletedItem | null }> {
    const outcome = await this.documents.removeInSession(
      session,
      ctx,
      deletion.parsed,
      deletion.locale,
      settings.get(deletion.parsed.key) ?? FOLDER_DEFAULTS,
    )
    return {
      result: {
        key: deletion.parsed.key,
        locale: deletion.locale,
        // A push deletes files that are already gone on every run after the
        // first, so `not-found` is the ordinary case rather than a problem.
        status: outcome.deleted ? 'deleted' : 'not-found',
        // The key serves nothing now, in either case.
        version: null,
      },
      deleted: outcome.deleted
        ? { key: deletion.parsed.key, locale: deletion.locale, wasPublished: outcome.wasPublished }
        : null,
    }
  }

  /**
   * Every entry of a push, validated, with all the failures in one 422.
   *
   * The same validators the single-document routes use, re-keyed under the
   * entry they belong to — a batch and a `PUT` must not be able to disagree
   * about what a valid key or a valid body is.
   */
  private prepareBatch(
    ctx: ContentContext,
    input: BulkInput,
    scope: SyncScope[] | null,
  ): { writes: BatchWrite[]; deletions: PreparedDeletion[] } {
    const fields: FieldErrors = {}
    const writes: BatchWrite[] = []
    const deletions: PreparedDeletion[] = []

    const writeSeen = new Set<string>()
    input.documents.forEach((document, index) => {
      const at = `documents.${index}`
      const prepared = collectFields(fields, at, () => prepareWrite(ctx, document))
      if (!prepared) return
      if (this.outsideScope(fields, at, scope, prepared)) return
      // Two entries for one document are two answers to one question, and which
      // of them wins is not something a client should have to know. Deletions
      // are counted separately: a key written and then deleted in one push is a
      // sequence, and the deletion wins by construction because every deletion
      // is applied after every write.
      const identity = identityOf(prepared.parsed.key, prepared.locale)
      if (writeSeen.has(identity)) {
        fields[`${at}.key`] ??= DUPLICATE_ENTRY
        return
      }
      writeSeen.add(identity)
      writes.push({ ...prepared, base: document.baseHash, index })
    })
    const deletionSeen = new Set<string>()
    input.deletions.forEach((deletion, index) => {
      const at = `deletions.${index}`
      const prepared = collectFields(fields, at, () => ({
        parsed: parseRequestKey(deletion.key),
        locale: resolveLocale(ctx.project, deletion.locale),
        base: deletion.baseHash,
      }))
      if (!prepared) return
      if (this.outsideScope(fields, at, scope, prepared)) return
      const identity = identityOf(prepared.parsed.key, prepared.locale)
      if (deletionSeen.has(identity)) {
        fields[`${at}.key`] ??= DUPLICATE_ENTRY
        return
      }
      deletionSeen.add(identity)
      deletions.push(prepared)
    })

    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_PUSH)
    return { writes, deletions }
  }

  /**
   * Whether one prepared entry falls outside the scope, filing the reason.
   *
   * Two answers rather than one, because the caller has two different mistakes
   * to fix: a key in a folder this checkout does not manage is a stray file,
   * while a key it does manage in a locale it does not is a `locales` line in
   * `quillet.config.ts`. A `null` scope is a push that claimed nothing, which
   * is unrestricted.
   */
  private outsideScope(
    fields: FieldErrors,
    at: string,
    scope: SyncScope[] | null,
    entry: { parsed: ParsedKey; locale: string },
  ): boolean {
    if (!scope) return false
    if (!underAnyPrefix(scope, entry.parsed.key)) {
      fields[`${at}.key`] = OUTSIDE_PREFIXES
      return true
    }
    if (!inScope(scope, entry.parsed.key, entry.locale)) {
      fields[`${at}.locale`] = OUTSIDE_LOCALES
      return true
    }
    return false
  }

  /**
   * The client's list, validated against the scope it claimed.
   *
   * A key outside the scope is refused rather than compared: the scope is what
   * "the client did not send this" is measured against, so a document from
   * outside it would be classified against a picture nobody said was complete.
   */
  private prepareLocals(
    ctx: ContentContext,
    scope: SyncScope[],
    documents: DiffInput['documents'],
  ): LocalEntry[] {
    const fields: FieldErrors = {}
    const locals: LocalEntry[] = []

    documents.forEach((document, index) => {
      const at = `documents.${index}`
      const prepared = collectFields(fields, at, () => ({
        parsed: parseRequestKey(document.key, COULD_NOT_DIFF),
        locale: resolveLocale(ctx.project, document.locale, COULD_NOT_DIFF),
      }))
      if (!prepared) return
      if (this.outsideScope(fields, at, scope, prepared)) return
      locals.push({
        key: prepared.parsed.key,
        locale: prepared.locale,
        hash: document.hash,
        lockHash: document.lockHash,
        lockVersion: document.lockVersion,
      })
    })

    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_DIFF)
    return locals
  }

  /** A document the server has and the client did not mention. */
  private missing(entry: RemoteEntry): DiffResult {
    return {
      key: entry.key,
      locale: entry.locale,
      status: classify(null, entry),
      remoteVersion: entry.version,
      remoteHash: entry.hash,
    }
  }
}
