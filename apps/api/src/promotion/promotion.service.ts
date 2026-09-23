import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model, type QueryFilter } from 'mongoose'
import { actorRef } from '../auth/actor'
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
  type SourceHead,
  type UpsertInput,
  type WriteOutcome,
} from '../documents/documents.service'
import {
  FOLDER_DEFAULTS,
  FoldersService,
  type EffectiveFolderSettings,
} from '../documents/folders.service'
import { identityOf, type ParsedKey } from '../documents/key.util'
import {
  NoSuchSchemaException,
  parseRequestKey,
  resolveLocale,
  TypeConflictException,
} from '../documents/inputs'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { PublishingService, type PublishInSessionResult } from '../documents/publishing.service'
import { BatchForbiddenException, checkMayWriteAll } from '../documents/sync-source'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { newSchemaBatchCache, type SchemaBatchCache } from '../schemas/schemas.service'
import {
  collectFields,
  inScope,
  OUTSIDE_LOCALES,
  OUTSIDE_PREFIXES,
  parseScope,
  reindexed,
  underAnyPrefix,
  type SyncScope,
} from '../sync/inputs'
import { SyncQueryService } from '../sync/sync-query.service'
import type { ContentItem, DeletedItem } from '../webhooks/events'
import { WebhooksOutbox } from '../webhooks/outbox'
import {
  classifyHead,
  decodeCursor,
  encodeCursor,
  metadataDiffers,
  missingRefsOf,
  promotionOrder,
  type ComparePosition,
  type CompareStatus,
  type HeadFacts,
} from './compare'
import {
  BAD_CURSOR,
  COULD_NOT_COMPARE,
  COULD_NOT_LIST_PROMOTIONS,
  COULD_NOT_PROMOTE,
  DUPLICATE_PROMOTION_ENTRY,
  MAX_SCOPE_DOCUMENTS,
  NO_SUCH_ENVIRONMENT,
  NO_SUCH_PROMOTION,
  PROMOTION_BASE_MOVED,
  PROMOTION_RACE_LOST,
  SAME_ENVIRONMENT,
  type CompareInput,
  type PromoteInput,
  type PromotionsQuery,
} from './inputs'
import { sourceContextOf } from './promotion-source'
import { Promotion, type PromotionDocument } from './schemas/promotion.schema'
import {
  toPromotionSummaryView,
  toPromotionView,
  type CompareItemView,
  type CompareResponse,
  type CompareSummary,
  type PromoteResponse,
  type PromoteResultView,
  type PromotionPage,
  type PromotionView,
} from './views'

/**
 * One entry, settled: what the source holds decides whether it is a write.
 *
 * Nothing here says what to do — that is read from the source inside the
 * transaction — so an entry is a key, a locale, the two bases it claims, and
 * where in the request it came from.
 */
type PreparedEntry = {
  parsed: ParsedKey
  locale: string
  /** The target head this entry claims; `undefined` is a `--force`. */
  base: string | null | undefined
  /** The source head this entry claims (§8.7); `undefined` is "whatever it holds". */
  sourceBase: string | null | undefined
  /** Its position in the request, so the response keeps request order. */
  index: number
}

/** What one committed promotion produced, for the announcement and the response. */
type AppliedPromotion = {
  promotionId: Types.ObjectId
  results: PromoteResultView[]
  /** `key@locale` of every entry whose write put a published document back. */
  revived: Set<string>
  /** `key@locale` of every entry whose own `searchable` moved (R16). */
  searchableMoved: Set<string>
  /** Every entry this call made live, for §5.5's events; empty without `publish`. */
  published: PublishChangedEvent[]
  /** Every schema key this call made live, for the `SCHEMA_CHANGED` after it. */
  publishedSchemas: string[]
  enqueued: number
}

@Injectable()
export class PromotionService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly environments: EnvironmentsService,
    private readonly queries: SyncQueryService,
    private readonly documents: DocumentsService,
    // The publish, run inside the promotion's own transaction (§5.5, R2).
    private readonly publishing: PublishingService,
    private readonly folders: FoldersService,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * How one environment stands against another, folder by folder and locale by
   * locale (§4).
   *
   * Reads and nothing else. It is what the dashboard shows and what a promotion
   * is later measured against, and a compare with a side effect would mean the
   * report changed the thing it is reporting on.
   *
   * Both sides are read with the same query and merged in key order, so a page
   * is two range scans and two `$in`s whatever the subtree holds. The summary
   * costs one more walk of each side and is computed **once**, on the first
   * page: paying for it per page would make draining a report cost the report's
   * size squared.
   */
  async compare(ctx: ContentContext, input: CompareInput): Promise<CompareResponse> {
    const scope = parseScope(ctx.project, input.scope, COULD_NOT_COMPARE)
    const source = await this.resolveSource(ctx, input.from, COULD_NOT_COMPARE)
    this.assertMayReadSource(ctx, source)
    const sourceCtx = sourceContextOf(ctx, source)

    const after = this.positionOf(input.cursor)
    // On the first page only, beside the summary that already walks both sides.
    // The bound is a property of the scope and the scope cannot change while a
    // report is being drained, so asking again on page 2 would buy nothing and
    // cost a client draining 20 000 rows forty pairs of `countDocuments`.
    if (after === null) await this.assertWithinBounds(sourceCtx, ctx, scope, source.key)

    // `limit + 1` from each side, merged and then cut: the merge can consume
    // rows from either side, so a page of `limit` needs `limit + 1` of each to
    // know whether there is another one.
    const page = { after, limit: input.limit }
    const [sourceHeads, targetHeads] = await Promise.all([
      this.queries.headsUnder(sourceCtx, scope, page),
      this.queries.headsUnder(ctx, scope, page),
    ])

    const merged = mergeHeads(sourceHeads, targetHeads)
    const trimmed = merged.slice(0, input.limit)
    const last = trimmed.at(-1) ?? null
    const nextCursor =
      merged.length > input.limit && last
        ? encodeCursor({ key: last.key, locale: last.locale })
        : null

    // Every key the target can answer this page's references with, in one
    // `$in`. Asked of the whole target rather than read off `targetHeads`,
    // which covers the scope only: a component the target already holds
    // outside the folders being compared is not dangling (§4.2).
    const referenced = [...new Set(trimmed.flatMap((pair) => pair.source?.refs ?? []))]
    const liveInTarget = await this.queries.liveKeysAmong(ctx, referenced)

    const items = trimmed.map((pair) => toItem(pair, liveInTarget, scope))

    return {
      from: source.key,
      to: ctx.environment.key,
      summary: after === null ? await this.summaryOf(sourceCtx, ctx, scope) : null,
      items,
      nextCursor,
    }
  }

  /**
   * Applies a chosen subset of a compare to the target, or none of it (§5).
   *
   * `SyncService.bulk`'s stages, in the same order and for the same reasons,
   * with one addition: the **source is read inside the transaction**, so what
   * lands is what the source held at the moment the promotion ran. An entry
   * whose source is absent becomes a deletion; every other entry becomes a
   * write of the source's type, body and metadata.
   *
   * A promotion of four hundred pages that half-landed would leave the target
   * in a state nobody asked for and no report describes, which is why every
   * refusal below refuses the whole call.
   */
  async promote(ctx: ContentContext, input: PromoteInput): Promise<PromoteResponse> {
    const scope = input.scope ? parseScope(ctx.project, input.scope, COULD_NOT_PROMOTE) : null
    const source = await this.resolveSource(ctx, input.from, COULD_NOT_PROMOTE)
    // Before a row of either environment is read, exactly as compare does it: a
    // key bound to the target may not read the source (§10).
    this.assertMayReadSource(ctx, source)
    const sourceCtx = sourceContextOf(ctx, source)
    const entries = this.prepareEntries(ctx, input, scope)
    const message = input.message ?? `Promoted from ${source.key}`

    // One folder read for the whole set, writes and deletions alike, before the
    // transaction opens — so a set the actor may not apply changes nothing.
    const { settings, refused } = await checkMayWriteAll(
      this.folders,
      ctx,
      entries.map((entry) => entry.parsed),
    )
    if (Object.keys(refused).length > 0) throw new BatchForbiddenException(refused)

    // The push's bounded loop, for the push's reason: two writers appending to
    // one document collide on the unique `(documentId, number)` index, which
    // carries no transient label and comes straight back out.
    for (let attempt = 1; ; attempt++) {
      try {
        // One schema cache per attempt, not per call: a retry re-runs the whole
        // transaction against a tree somebody else has moved.
        const applied = await this.applyPromotion(
          ctx,
          sourceCtx,
          entries,
          settings,
          newSchemaBatchCache(),
          { publish: input.publish, message, scope },
        )
        // After the commit, beside the events, exactly as a push does it.
        if (applied.enqueued > 0) this.outbox.wake()
        await this.announce(ctx, applied)
        return { promotion: applied.promotionId.toString(), results: applied.results }
      } catch (err) {
        if (!isLostRace(err)) throw err
        if (attempt < MAX_ATTEMPTS) continue
        throw new WriteConflictException(PROMOTION_RACE_LOST)
      }
    }
  }

  /**
   * The promotions **into** one environment, newest first (§7).
   *
   * Keyset on `_id` rather than an offset: an ObjectId is monotonic in time,
   * so walking it descending is the same order as "newest first" and costs one
   * index scan whatever page somebody is on. A cursor this API did not issue is
   * a 422 under this route's own heading: the sentence is the compare's, because
   * the mistake is the same one, but the heading names what the caller was
   * doing and nobody listing a trail was comparing anything.
   */
  async list(ctx: ContentContext, query: PromotionsQuery): Promise<PromotionPage> {
    const filter: QueryFilter<PromotionDocument> = { toEnvId: ctx.environment._id }
    if (query.cursor !== undefined) {
      if (!Types.ObjectId.isValid(query.cursor)) {
        throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_LIST_PROMOTIONS)
      }
      filter._id = { $lt: new Types.ObjectId(query.cursor) }
    }
    const rows = await this.promotions
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      // `entries` is the one field a listing must not carry: ten records with
      // five hundred entries each would be a listing the size of the promotion.
      .select({ entries: 0 })
      .lean()
      .exec()

    const items = rows.slice(0, query.limit)
    return {
      items: items.map(toPromotionSummaryView),
      nextCursor: rows.length > query.limit ? String(items.at(-1)?._id) : null,
    }
  }

  /**
   * One record, with its entries.
   *
   * Filtered on `toEnvId` as well as `_id`: a record belongs to the environment
   * it promoted **into**, and asking for one on another environment's route is
   * a 404 rather than a cross-environment read. An `id` that is not an ObjectId
   * at all takes the same answer, because "there is no such record" is true of
   * it too and a cast error would be a 500 about our internals.
   */
  async one(ctx: ContentContext, id: string): Promise<PromotionView> {
    const row = Types.ObjectId.isValid(id)
      ? await this.promotions
          .findOne({ _id: new Types.ObjectId(id), toEnvId: ctx.environment._id })
          .lean()
          .exec()
      : null
    if (!row) throw new NotFoundException(NO_SUCH_PROMOTION)
    return toPromotionView(row)
  }

  /**
   * Every entry validated, and all the failures reported together (§5.2 step 1).
   *
   * The mistakes a caller fixes in a form, heard about one call at a time, are
   * the slowest possible way to fix a selection — so the key grammar, the
   * locale, the duplicates and the scope are all checked before any of them is
   * refused.
   */
  private prepareEntries(
    ctx: ContentContext,
    input: PromoteInput,
    scope: SyncScope[] | null,
  ): PreparedEntry[] {
    const fields: FieldErrors = {}
    const seen = new Set<string>()
    const prepared: PreparedEntry[] = []

    input.entries.forEach((entry, index) => {
      const at = `entries.${index}`
      const parsed = collectFields(fields, at, () => parseRequestKey(entry.key, COULD_NOT_PROMOTE))
      const locale = collectFields(fields, at, () =>
        resolveLocale(ctx.project, entry.locale, COULD_NOT_PROMOTE),
      )
      if (!parsed || locale === undefined) return

      const identity = identityOf(parsed.key, locale)
      if (seen.has(identity)) {
        fields[`${at}.key`] = DUPLICATE_PROMOTION_ENTRY
        return
      }
      seen.add(identity)

      if (scope && !inScope(scope, parsed.key, locale)) {
        // Which half of the scope refused it, so the sentence is actionable: a
        // folder that is not named at all and a locale that is not are two
        // different things to fix.
        const underFolder = underAnyPrefix(scope, parsed.key)
        fields[`${at}.${underFolder ? 'locale' : 'key'}`] = underFolder
          ? OUTSIDE_LOCALES
          : OUTSIDE_PREFIXES
        return
      }

      prepared.push({ parsed, locale, base: entry.baseHash, sourceBase: entry.sourceHash, index })
    })

    if (Object.keys(fields).length > 0) {
      throw new FieldValidationException(fields, COULD_NOT_PROMOTE)
    }
    return prepared
  }

  /**
   * One attempt: a fresh session, one transaction, all of it (§5.2).
   *
   * A new session per attempt rather than a reused one, exactly as a push does
   * — a session that has already ended a transaction is not the thing to start
   * the next one with — and every accumulator is **reset** inside the callback,
   * because `withTransaction` runs it again on a transient error and a second
   * run must not report the first one's results twice nor write its rows twice.
   */
  private async applyPromotion(
    ctx: ContentContext,
    sourceCtx: ContentContext,
    entries: PreparedEntry[],
    settings: Map<string, EffectiveFolderSettings>,
    schemas: SchemaBatchCache,
    options: { publish: boolean; message: string; scope: SyncScope[] | null },
  ): Promise<AppliedPromotion> {
    const session = await this.connection.startSession()
    let applied: AppliedPromotion | undefined
    try {
      await session.withTransaction(async () => {
        const now = new Date()
        const promotionId = new Types.ObjectId()
        const results = new Array<PromoteResultView>(entries.length)
        const revived = new Set<string>()
        const searchableMoved = new Set<string>()
        // By request index, so a consumer reading the promotion's
        // `content.published` row reads it in the order the call was written.
        const revivedAt = new Array<ContentItem | null>(entries.length).fill(null)
        const deletedItems: DeletedItem[] = []
        let enqueued = 0

        // The source environment, re-read in the session: one deleted between
        // the guard and the commit would otherwise read as "absent everywhere"
        // and turn every entry into a deletion (§8.8).
        await this.assertSourceStillThere(session, sourceCtx)

        // The source heads for every entry, in this transaction: one `$or` and
        // one `$in`, as `headsOf` does it.
        const heads = await this.documents.sourceHeadsOf(
          session,
          sourceCtx,
          entries.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
        )
        const held = (entry: PreparedEntry): boolean =>
          heads.has(identityOf(entry.parsed.key, entry.locale))
        const writes = entries.filter(held)
        const deletions = entries.filter((entry) => !held(entry))
        const byIdentity = new Map(
          writes.map((entry) => [identityOf(entry.parsed.key, entry.locale), entry]),
        )

        // Every base, the target's and the source's, before anything is written.
        await this.assertBases(session, ctx, entries, heads)

        // The write order of §5.2 step 5, applied to the writes only.
        const ordered = promotionOrder(
          writes.map((write) => ({ ...write, key: write.parsed.key })),
          ctx.project.defaultLocale,
        )
        const indexes = ordered.filter((entry) => entry.parsed.isIndex)
        const rest = ordered.filter((entry) => !entry.parsed.isIndex)

        // Every default-locale body a translation of this promotion could fall
        // back to, read once and before any of it is applied.
        const bases = await this.documents.currentBases(
          session,
          ctx,
          ordered
            .filter((entry) => entry.locale !== ctx.project.defaultLocale)
            .map((entry) => entry.parsed.key),
        )

        const apply = async (
          entry: PreparedEntry,
          folders: Map<string, EffectiveFolderSettings>,
        ): Promise<void> => {
          const head = heads.get(identityOf(entry.parsed.key, entry.locale))
          // Unreachable: `ordered` is built from the entries that have a head.
          if (!head) throw new Error('A promoted entry lost its source head.')
          const outcome = await this.writeOne(
            session,
            ctx,
            entry,
            head,
            options.message,
            sourceCtx.environment.key,
            promotionId,
            folders,
            schemas,
            bases,
          )
          results[entry.index] = outcome.result
          if (outcome.revived) revived.add(identityOf(entry.parsed.key, entry.locale))
          if (outcome.searchableMoved) {
            searchableMoved.add(identityOf(entry.parsed.key, entry.locale))
          }
          revivedAt[entry.index] = outcome.revivedItem
        }

        for (const entry of indexes) await apply(entry, settings)

        // Re-read *inside* the transaction, and only when this call has
        // actually written a folder index: `settings` was read before the
        // transaction opened, which is right for the policy question and a
        // version behind for the binding one.
        const binding =
          indexes.length > 0
            ? await this.bindingSettings(session, ctx, [...rest, ...deletions])
            : settings

        for (const entry of rest) await apply(entry, binding)

        // Every deletion of the call, guarded together and after the writes: a
        // page and the component it stops using are promoted in one call, and
        // the guard has to be looking at the edits above.
        await this.documents.assertDeletableAll(
          session,
          ctx,
          deletions.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
        )
        for (const entry of deletions) {
          const outcome = await this.documents.removeInSession(
            session,
            ctx,
            entry.parsed,
            entry.locale,
            binding.get(entry.parsed.key) ?? FOLDER_DEFAULTS,
          )
          results[entry.index] = {
            key: entry.parsed.key,
            locale: entry.locale,
            // The second run of an idempotent promotion deletes what is already
            // gone, so `not-found` is an answer rather than a problem.
            status: outcome.deleted ? 'deleted' : 'not-found',
            version: null,
            publishStatus: null,
          }
          if (outcome.deleted) {
            deletedItems.push({
              key: entry.parsed.key,
              locale: entry.locale,
              wasPublished: outcome.wasPublished,
            })
          }
        }

        // Everything that was written — `created`, `updated` and `unchanged`
        // alike — made live as one batch inside this same transaction (§5.5),
        // so a release is one instant on the target's timeline. The deletions
        // are not in it: they have already taken their keys out of delivery.
        const published: PublishChangedEvent[] = []
        const publishedSchemas: string[] = []
        const publishSchemaItems: { name: string; version: number | null }[] = []
        if (options.publish && writes.length > 0) {
          const batch = await this.publishBatch(session, ctx, writes, now)
          for (const result of batch.results) {
            const entry = byIdentity.get(identityOf(result.key, result.locale))
            // Unreachable: the batch was built from `writes`.
            if (!entry) throw new Error('A published entry left the promotion.')
            results[entry.index] = {
              ...results[entry.index],
              // `published` when this call made the head live; `unchanged` when
              // it was live already (§5.3).
              publishStatus: result.status === 'published' ? 'published' : 'unchanged',
            }
          }
          published.push(...batch.changed)
          publishedSchemas.push(...batch.schemaItems.map((item) => `${SCHEMAS_PREFIX}${item.name}`))
          publishSchemaItems.push(...batch.schemaItems)
          // Over the revive's own item rather than beside it: a key this call
          // both revived and published was live at the old version for no part
          // of this transaction, and a consumer must not be told about a
          // version nothing was ever served from. Where the publish changed
          // nothing — a revive of an identical body, still pointing at the
          // version it was serving — the revive's item is the true one and
          // stays.
          for (const item of batch.items) {
            const entry = byIdentity.get(identityOf(item.key, item.locale))
            // Unreachable: the batch was built from `writes`.
            if (!entry) throw new Error('A published entry left the promotion.')
            revivedAt[entry.index] = item
          }
        }

        // One row per kind for the whole promotion (R1), after the last write
        // and sharing this transaction's `now`. `revivedAt` is indexed by
        // request position, so the merged row reads in the order the call was
        // written.
        const revivedItems = revivedAt.filter((item): item is ContentItem => item !== null)
        if (revivedItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.published',
            occurredAt: now,
            data: { items: revivedItems },
          })
        }
        if (publishSchemaItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'schema.published',
            occurredAt: now,
            data: { items: publishSchemaItems },
          })
        }
        if (deletedItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.deleted',
            occurredAt: now,
            data: { items: deletedItems },
          })
        }

        // The record, in the same transaction: a committed promotion has its
        // record and an aborted one has none (§3.1).
        await this.promotions.create(
          [
            {
              _id: promotionId,
              projectId: ctx.project._id,
              kind: 'promote',
              fromEnvId: sourceCtx.environment._id,
              fromKey: sourceCtx.environment.key,
              toEnvId: ctx.environment._id,
              toKey: ctx.environment.key,
              actor: actorRef(ctx.actor),
              at: now,
              scope:
                options.scope?.map((entry) => ({
                  prefix: entry.prefix,
                  locales: entry.locales ?? null,
                })) ?? null,
              publish: options.publish,
              message: options.message,
              counts: countsOf(results),
              entries: results.map((result) => ({
                key: result.key,
                locale: result.locale,
                status: result.status,
                version: result.version,
                published: result.publishStatus === 'published',
              })),
            },
          ],
          { session, ordered: true },
        )

        applied = {
          promotionId,
          results,
          revived,
          searchableMoved,
          published,
          publishedSchemas,
          enqueued,
        }
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!applied) throw new Error('The promotion transaction committed nothing.')
    return applied
  }

  /** The source, still there when the transaction opened (§8.8). */
  private async assertSourceStillThere(
    session: ClientSession,
    sourceCtx: ContentContext,
  ): Promise<void> {
    const still = await this.environments.existsInSession(session, sourceCtx.environment._id)
    if (!still) throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, COULD_NOT_PROMOTE)
  }

  /**
   * Every entry that named a base, checked against the head it will be applied
   * to — inside the transaction, so the check and the write see one snapshot.
   *
   * One mismatch refuses the whole call, and every entry is checked before any
   * of them is refused, so a selection that has fallen behind on six rows
   * learns about six in one compare. `sourceHash` is checked here too (§8.7):
   * the dashboard does not send it, and a caller that must copy exactly what it
   * compared does.
   */
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    entries: PreparedEntry[],
    sourceHeads: Map<string, SourceHead>,
  ): Promise<void> {
    const claimed = entries.filter((entry) => entry.base !== undefined)
    const targetHeads = claimed.length
      ? await this.documents.headsOf(
          session,
          ctx,
          claimed.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
        )
      : new Map<string, { version: number; hash: string }>()

    const conflicts: BaseConflict[] = []
    for (const entry of entries) {
      const identity = identityOf(entry.parsed.key, entry.locale)
      if (entry.base !== undefined) {
        const head = targetHeads.get(identity) ?? null
        const matches = entry.base === null ? head === null : head?.hash === entry.base
        if (!matches) {
          conflicts.push({
            key: entry.parsed.key,
            locale: entry.locale,
            remoteVersion: head?.version ?? null,
            remoteHash: head?.hash ?? null,
          })
          continue
        }
      }
      if (entry.sourceBase !== undefined) {
        const head = sourceHeads.get(identity) ?? null
        const matches = entry.sourceBase === null ? head === null : head?.hash === entry.sourceBase
        if (!matches) {
          // The source moved between the compare and the promotion. Same code,
          // same envelope; `remoteHash` names the source's current hash.
          conflicts.push({
            key: entry.parsed.key,
            locale: entry.locale,
            remoteVersion: head?.version ?? null,
            remoteHash: head?.hash ?? null,
          })
        }
      }
    }
    // Not a lost race, so the retry loop rethrows it untouched and
    // `withTransaction` aborts: nothing the call had written survives.
    if (conflicts.length > 0) throw new BaseMismatchException(conflicts, PROMOTION_BASE_MOVED)
  }

  /** The folder settings, re-read in the session after the `_index` group landed. */
  private async bindingSettings(
    session: ClientSession,
    ctx: ContentContext,
    entries: { parsed: ParsedKey }[],
  ): Promise<Map<string, EffectiveFolderSettings>> {
    if (entries.length === 0) return new Map()
    return this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      entries.map((entry) => entry.parsed.key),
      ctx.project.defaultLocale,
      'current',
      session,
    )
  }

  /**
   * One entry, written into the target through the ordinary save path.
   *
   * `writeInSession` and nothing else: the body is sanitised, hashed,
   * ref-extracted, asset-extracted (both walks — R6), preview-derived and
   * binding-stamped by exactly the code a `PUT` uses, so a promoted document is
   * a saved document in every way but its message and its `origin`.
   *
   * Validation happens **in the target** (§2): a body is measured against the
   * schema in force *there*, because that is where it is about to live. The two
   * refusals a promotion re-words are the ones whose fix is a second row in the
   * same table — a missing schema and a type conflict — and everything else is
   * the save's own sentence, re-keyed under the entry.
   */
  private async writeOne(
    session: ClientSession,
    ctx: ContentContext,
    entry: PreparedEntry,
    head: SourceHead,
    message: string,
    fromEnvKey: string,
    promotionId: Types.ObjectId,
    settings: Map<string, EffectiveFolderSettings>,
    schemas: SchemaBatchCache,
    bases: LocaleBases,
  ): Promise<WriteOutcome & { result: PromoteResultView }> {
    const input: UpsertInput = {
      key: entry.parsed.key,
      locale: entry.locale,
      type: head.type,
      content: head.content,
      title: head.title,
      order: head.order,
      tags: head.tags,
      searchable: head.searchable,
      schema: head.schemaName,
      message,
    }

    let outcome: WriteOutcome
    try {
      // The `PUT`'s own front door, and not a formality: `writeInSession`
      // repeats none of the four pure guards `prepareWrite` runs — the body
      // against the type it claims, the nesting depth, the schema-document
      // rules and the `_singletons/` key rule — and its `NO_SINGLETONS`
      // shortcut is only safe *because* `assertSingletonKey` has already
      // refused a non-json document under `_singletons/`. The source having
      // been saved once is not proof they hold: the import writes rows straight
      // into the collection, and a project whose `defaultLocale` has moved
      // since has rows `assertSchemaDocument` would refuse today. So a promoted
      // body is measured by exactly what a `PUT` of it would be measured by.
      const prepared = prepareWrite(ctx, input)
      outcome = await this.documents.writeInSession(
        session,
        ctx,
        prepared,
        settings.get(entry.parsed.key) ?? FOLDER_DEFAULTS,
        schemas,
        bases,
        { kind: 'promote', fromEnvKey, fromVersion: head.version, promotionId },
      )
    } catch (err) {
      throw reindexed(
        this.reword(err, ctx, head, fromEnvKey),
        `entries.${entry.index}`,
        COULD_NOT_PROMOTE,
      )
    }

    // `created`, `updated`, `unchanged` — the push's three, with one refinement
    // (§5.3): a promotion whose only effect is a title says `updated`, because
    // that is what it did. A push keeps saying `unchanged` for that case, since
    // a lock file records bodies.
    const status = outcome.created
      ? 'created'
      : outcome.appended || outcome.revived || outcome.metadataChanged
        ? 'updated'
        : 'unchanged'

    return {
      ...outcome,
      result: {
        key: entry.parsed.key,
        locale: entry.locale,
        status,
        version: outcome.view.version,
        publishStatus: null,
      },
    }
  }

  /**
   * Every entry this promotion wrote, made live in the transaction that wrote
   * it (§5.5).
   *
   * `PublishingService`'s own decision and its own check, asked for rather than
   * written again: a body about to be served is measured against the target's
   * **published** schemas, a typed reference must be live already or be in this
   * batch, and a schema's bare `$ref`s must be too. They are the publish
   * route's rules because they are literally the publish route's rules, and a
   * second reading of §5.5 here would be a thing to keep in step.
   *
   * In **request** order rather than the write order the drafts needed: by now
   * every draft has landed, so no entry of the batch depends on another being
   * decided first, and the items it hands back go straight into the promotion's
   * own `content.published` row in the order the call was written (R1).
   */
  private async publishBatch(
    session: ClientSession,
    ctx: ContentContext,
    writes: PreparedEntry[],
    now: Date,
  ): Promise<PublishInSessionResult> {
    const { type, decide, check } = this.publishing.publishBatchArgs(
      ctx,
      COULD_NOT_PROMOTE,
      // A publish keys its refusals under `documents.N`; this caller sent
      // `entries`, and §5.5 says the 422 names the entry the person chose.
      (at) => `entries.${writes[at]?.index ?? at}`,
    )
    return this.publishing.publishInSession(
      session,
      ctx,
      writes.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
      now,
      COULD_NOT_PROMOTE,
      type,
      decide,
      check,
    )
  }

  /**
   * The two refusals a promotion says better than a save can.
   *
   * A save says "this project has no schema named hero"; a promotion can say
   * which environment lacks it and that promoting `_schemas/hero` in the same
   * call is the fix. A save says "delete it and create a new one"; a promotion
   * can name both environments and both types. Everything else travels
   * untouched — the save's sentences are the right sentences, and `reindexed`
   * puts them under the entry.
   */
  private reword(err: unknown, ctx: ContentContext, head: SourceHead, fromEnvKey: string): unknown {
    if (err instanceof NoSuchSchemaException) {
      // The name off the exception rather than out of its sentence: the schema
      // that is missing may be the target folder's `defaultSchema` rather than
      // the one this document names (§8.3), and that is the one to promote.
      const name = err.schemaName
      return new FieldValidationException(
        {
          schema: `No schema "${name}" in ${ctx.environment.key}; promote _schemas/${name} with it.`,
        },
        COULD_NOT_PROMOTE,
      )
    }
    if (err instanceof TypeConflictException) {
      // `writeInSession` refuses a type change; the entry is the one that has
      // to say which environment holds which type.
      return new FieldValidationException(
        {
          type:
            `This document is ${err.currentType} in ${ctx.environment.key} and ${head.type} in ` +
            `${fromEnvKey}. Delete it in ${ctx.environment.key} first.`,
        },
        COULD_NOT_PROMOTE,
      )
    }
    return err
  }

  /**
   * What a committed promotion tells the rest of the process.
   *
   * `SyncService.announce`, handler for handler, because a promotion writes
   * drafts exactly as a push does and the four exceptions are the same four: a
   * moved `searchable` (R16), a revive, a folder's `_index` and a schema
   * document — plus, with `publish`, the publish's own `PUBLISH_CHANGED` and
   * `SCHEMA_CHANGED` per entry it made live (§5.5, R3).
   *
   * After the commit, awaited one at a time: the 200 is the caller's evidence
   * that the delivery cache has forgotten and the search index has moved.
   * Nothing here can fail the promotion — `@nestjs/event-emitter` wraps every
   * `@OnEvent` listener in a try/catch — so a broken subscriber logs and is
   * skipped rather than rejecting a transaction that has already committed.
   */
  private async announce(ctx: ContentContext, applied: AppliedPromotion): Promise<void> {
    // What the publish step already speaks for. A key this call both revived
    // and published has one thing to say about what delivery now serves, not
    // two (R3), and the publish's own event is the one that names the version
    // a reader will get.
    const live = new Set(applied.published.map((event) => identityOf(event.key, event.locale)))
    for (const result of applied.results) {
      const identity = identityOf(result.key, result.locale)
      // Ahead of the status branches and raised for every status: re-promoting
      // an identical body with `searchable: false` reports `unchanged` and has
      // still moved the flag. The set is what decides (R16).
      await announceSearchable(
        this.events,
        ctx,
        result.key,
        result.locale,
        applied.searchableMoved.has(identity),
      )
      if (result.status === 'created' || result.status === 'updated') {
        await announceSchema(this.events, ctx, result.key)
        await announceSettings(this.events, ctx, result.key, true)
        // A write to a key somebody had deleted leaves `publishedVersionId`
        // alone, so the document is live again the moment this commits.
        if (applied.revived.has(identity) && !live.has(identity)) {
          await this.emitPublishChanged(ctx, result)
        }
        continue
      }
      if (result.status !== 'deleted') continue
      // A deleted schema is a rule the environment no longer has.
      await announceSchema(this.events, ctx, result.key)
      await this.emitPublishChanged(ctx, result)
    }
    // Task 5's half: everything this call made live.
    for (const event of applied.published) await this.events.emitAsync(PUBLISH_CHANGED, event)
    // A `_schemas/` key that this call both wrote and published is announced
    // twice — once by the `created`/`updated` branch above for the draft, once
    // here for the version now live. Deliberately not deduplicated the way
    // `live` deduplicates `PUBLISH_CHANGED`: `SCHEMA_CHANGED` carries no
    // version and its only subscriber forgets a compiled validator and bumps
    // an invalidation counter, so a second one forgets what is already
    // forgotten. The two are also genuinely two facts —
    // the draft rule moved, and then the published rule did — and collapsing
    // them would mean a draft-only promotion and a published one told the
    // process different things about the same write.
    for (const key of applied.publishedSchemas) await announceSchema(this.events, ctx, key)
  }

  /** The event that says what this environment serves for a key has moved. */
  private async emitPublishChanged(ctx: ContentContext, result: PromoteResultView): Promise<void> {
    const event: PublishChangedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      key: result.key,
      locale: result.locale,
    }
    await this.events.emitAsync(PUBLISH_CHANGED, event)
  }

  /**
   * The environment the body named, or the 422 that says why not (§4.1).
   *
   * A body field rather than a path segment, so an unknown source is a field
   * error the form can place rather than a 404 about the route. Shared by
   * compare and promote, because the two sentences are the same sentences.
   */
  async resolveSource(
    ctx: ContentContext,
    from: string,
    heading: string,
  ): Promise<EnvironmentDocument> {
    let source: EnvironmentDocument
    try {
      source = await this.environments.byKey(ctx.project._id.toString(), from)
    } catch {
      throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, heading)
    }
    if (source._id.equals(ctx.environment._id)) {
      throw new FieldValidationException({ from: SAME_ENVIRONMENT }, heading)
    }
    return source
  }

  /**
   * An environment-bound key may not read across the boundary it is bound to
   * (§10).
   *
   * `EnvironmentParamGuard` has already refused a key bound to anything but the
   * target, so a key that still carries a binding here is bound to the target
   * — and the source is the one environment this call reads that its binding
   * says nothing about. Refused before a row is read, and refused for compare
   * and promote alike: both are a read of the source.
   *
   * A 403 that names both environments rather than a 404 that hides one: the
   * key belongs to this project and both keys are its owner's own, so the
   * honest answer is the one whoever configured the CI job can act on.
   */
  assertMayReadSource(ctx: ContentContext, source: EnvironmentDocument): void {
    const actor = ctx.actor
    if (actor.kind !== 'key' || actor.envId === null) return
    throw new ForbiddenException(
      `This key is bound to ${ctx.environment.key} and cannot read ${source.key}.`,
    )
  }

  /** A cursor, or the 422 for one this API did not issue. */
  private positionOf(cursor: string | null): ComparePosition | null {
    if (cursor === null) return null
    const position = decodeCursor(cursor)
    if (position === null) {
      throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_COMPARE)
    }
    return position
  }

  /**
   * The size at which a report stops being a page (§4.5).
   *
   * A `countDocuments` per side, so the refusal is immediate rather than
   * arrived at by draining the thing it refuses. The sentence names the
   * environment that is over the bound, because "narrow it" is advice somebody
   * can only act on if they know which side is large.
   *
   * Asked on the first page only, where the summary's two walks already are.
   */
  private async assertWithinBounds(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
    fromKey: string,
  ): Promise<void> {
    const [source, target] = await Promise.all([
      this.queries.countUnder(sourceCtx, scope),
      this.queries.countUnder(ctx, scope),
    ])
    const over =
      source > MAX_SCOPE_DOCUMENTS
        ? fromKey
        : target > MAX_SCOPE_DOCUMENTS
          ? ctx.environment.key
          : null
    if (over === null) return
    throw new FieldValidationException(
      {
        scope: `This scope covers more than ${MAX_SCOPE_DOCUMENTS.toLocaleString('en-GB').replace(
          /,/g,
          ' ',
        )} documents in ${over}; narrow it.`,
      },
      COULD_NOT_COMPARE,
    )
  }

  /** The counts over the whole scope, one walk per side (§4.2). */
  private async summaryOf(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
  ): Promise<CompareSummary> {
    const [source, target] = await Promise.all([
      this.queries.remoteUnder(sourceCtx, scope),
      this.queries.remoteUnder(ctx, scope),
    ])
    const byIdentity = new Map(
      target.map((entry) => [identityOf(entry.key, entry.locale), entry] as const),
    )
    const summary: CompareSummary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
    const seen = new Set<string>()
    for (const entry of source) {
      const identity = identityOf(entry.key, entry.locale)
      seen.add(identity)
      const found = byIdentity.get(identity)
      if (!found) summary.added += 1
      else if (found.hash === entry.hash) summary.unchanged += 1
      else summary.changed += 1
    }
    for (const entry of target) {
      if (!seen.has(identityOf(entry.key, entry.locale))) summary.removed += 1
    }
    return summary
  }
}

/** The totals the record stores, so the listing needs no `entries` (§3.1). */
function countsOf(results: PromoteResultView[]): {
  created: number
  updated: number
  unchanged: number
  deleted: number
  notFound: number
  published: number
} {
  const counts = { created: 0, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 }
  for (const result of results) {
    if (result.status === 'not-found') counts.notFound += 1
    else counts[result.status] += 1
    if (result.publishStatus === 'published') counts.published += 1
  }
  return counts
}

/** One `key@locale` as both sides hold it. */
type HeadPair = { key: string; locale: string; source: HeadFacts | null; target: HeadFacts | null }

/**
 * Two sorted lists, walked together in `(key, locale)` order.
 *
 * A merge rather than a map-and-sort, because both sides already arrive sorted
 * and the report's order *is* that order: building a map would throw the sort
 * away and then pay to recover it.
 */
function mergeHeads(source: HeadFacts[], target: HeadFacts[]): HeadPair[] {
  const pairs: HeadPair[] = []
  let left = 0
  let right = 0
  const before = (a: HeadFacts, b: HeadFacts): number =>
    a.key === b.key
      ? a.locale < b.locale
        ? -1
        : a.locale > b.locale
          ? 1
          : 0
      : a.key < b.key
        ? -1
        : 1
  while (left < source.length || right < target.length) {
    const a = source[left]
    const b = target[right]
    if (a && b && before(a, b) === 0) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: b })
      left += 1
      right += 1
    } else if (b === undefined || (a !== undefined && before(a, b) < 0)) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: null })
      left += 1
    } else {
      pairs.push({ key: b.key, locale: b.locale, source: null, target: b })
      right += 1
    }
  }
  return pairs
}

/** One merged pair, as the row the dashboard draws. */
function toItem(
  pair: HeadPair,
  liveInTarget: ReadonlySet<string>,
  scope: SyncScope[],
): CompareItemView {
  const status: CompareStatus = classifyHead(pair.source, pair.target)
  const shown = pair.source ?? pair.target
  // Unreachable: `mergeHeads` never produces a pair with neither side.
  if (!shown) throw new Error('Nothing to compare: neither environment holds this document.')
  return {
    key: pair.key,
    locale: pair.locale,
    status,
    type: shown.type,
    targetType: pair.target?.type ?? null,
    title: shown.title,
    sourceVersion: pair.source?.version ?? null,
    sourceHash: pair.source?.hash ?? null,
    targetVersion: pair.target?.version ?? null,
    targetHash: pair.target?.hash ?? null,
    metadataDiffers: metadataDiffers(pair.source, pair.target),
    // Empty for a `removed` row and for anything that is not a `json`
    // document: neither has a source body to point anywhere from.
    missingRefs:
      pair.source && pair.source.type === 'json'
        ? missingRefsOf(pair.source.refs, liveInTarget, scope)
        : [],
  }
}
