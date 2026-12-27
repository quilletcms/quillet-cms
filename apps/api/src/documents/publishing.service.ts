import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import {
  FieldValidationException,
  type FieldErrorBody,
  type FieldErrors,
} from '../common/errors/field-error'
import type { IdLike } from '../common/id'
import { WriteConflictException } from '../common/errors/write-conflict'
import { linkRefsOf } from '../schemas/links'
import {
  collectReferences,
  noDocumentAt,
  publishTargetFirst,
  referenceField,
  referenceNameAt,
} from '../schemas/references'
import {
  brokenSchema,
  publishSchemaFirst,
  schemaNameOf,
  SCHEMAS_PREFIX,
} from '../schemas/schema-key'
import { bareRefsIn } from '../schemas/schema-walk'
import { SCHEMA_CHANGED, type SchemaChangedEvent } from '../schemas/schemas.events'
import { sanitiseAt } from '../schemas/sanitise'
import { newSchemaBatchCache, SchemasService } from '../schemas/schemas.service'
import {
  defaultLocaleBodies,
  hasLiveBase,
  mergedBody,
  type LocaleBases,
  type ResolvedBody,
} from './bases'
import { previewOf } from '../schemas/preview'
import type { ContentItem, SubscribableEvent } from '../webhooks/events'
import { WebhooksOutbox } from '../webhooks/outbox'
import { contentHash } from './content-hash'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { parseRequestKey, resolveLocale } from './inputs'
import { identityOf, type ParsedKey } from './key.util'
import { attributeFallbacks } from './merge'
import { PUBLISH_CHANGED, type PublishChangedEvent } from './publishing.events'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { assertMayWriteAll } from './sync-source'
import { effectiveSchemaOf, NO_KEY_BINDING, type KeyBinding } from './views'

/**
 * One document a caller asked to publish. `locale` defaults to the project's.
 *
 * `version` is a precondition rather than a choice of what to publish: it names
 * the version the caller reviewed, and a draft that has moved past it is
 * refused. Omitted, the current draft is published as it always was.
 */
export type PublishTarget = { key: string; locale?: string; version?: number }

/**
 * What a publish did to one document.
 *
 * `unchanged` is a real answer rather than an error: republishing what is
 * already live is what a "publish everything" button does, and a CI job running
 * twice must be able to tell "nothing to do" apart from "it worked".
 */
export const PUBLISH_STATUSES = ['published', 'unchanged', 'unpublished'] as const

export type PublishStatus = (typeof PUBLISH_STATUSES)[number]

/** The state of one document after the call, and how it got there. */
export type PublishResult = {
  key: string
  locale: string
  /** The version that is live now, or `null` when nothing is. */
  version: number | null
  /** When it went live, or `null` when nothing is live. */
  publishedAt: Date | null
  status: PublishStatus
}

export const COULD_NOT_PUBLISH = 'Could not publish.'
export const COULD_NOT_UNPUBLISH = 'Could not unpublish.'

/** What a batch says about a key that names nothing it could publish. */
const NOT_FOUND = 'Document not found.'
export const NOTHING_TO_PUBLISH = 'This document has no content to publish.'

/**
 * A document whose `currentVersionId` names a version that is not there.
 *
 * Corruption rather than a bad request: only a write that failed between
 * creating the version and moving the pointer can produce it, and there is
 * nothing the caller can change about their request to make it work. It used to
 * publish — moving the live pointer onto nothing and answering 200 with
 * `version: null`, which reads as a successful publish of an empty page.
 *
 * The documented `internal` envelope, verbatim, so the 500 a client sees is the
 * one the contract describes; which document it was goes to the log, where the
 * person who can repair it will look.
 */
class DanglingVersionException extends HttpException {
  constructor() {
    super({ error: 'internal', message: 'Something went wrong.' }, HttpStatus.INTERNAL_SERVER_ERROR)
  }
}

/**
 * Thrown by `dryRun` to roll its transaction back. Never leaves the method: it
 * is how a check that had to run inside a transaction — `assertPublishable`
 * rewrites a body it sanitises — is undone without a second code path that
 * does everything except write.
 */
class DryRunRollback extends Error {}

/** What a publish would do, without doing it. */
export type DryRun = {
  results: PublishResult[]
  /**
   * Why the publish would be refused, keyed as a 422 would key it; empty when
   * it would go through.
   */
  problems: FieldErrors
  /**
   * For the refusals that are about *another* document, the key they are about,
   * by the same path `problems` keys them under.
   *
   * Collected where the refusal is written rather than parsed back out of the
   * sentence: a summary that wants to link to the document somebody has to
   * publish first should not be reading a key out of English.
   */
  targets: Record<string, string>
}

/**
 * One target, with its key parsed, its locale settled and the entry of the
 * request it came from.
 *
 * `index` is carried because `resolveTargets` deduplicates: a batch that names
 * the same document twice is one target and two entries, and every field path a
 * failure reports has to point at an entry the caller actually sent. Without it
 * `documents.1` would mean "the second target after deduplication", which is a
 * position in a list only this service has ever seen.
 *
 * @internal Exported only because `PublishBatchArgs` names it. A caller
 * assembles a publish through `publishBatchArgs`; building a `decide` or a
 * `check` of its own is what that function exists to prevent.
 */
export type ResolvedTarget = { parsed: ParsedKey; locale: string; index: number; version?: number }

/**
 * Where a refusal about the *n*-th target of a batch is reported.
 *
 * A publish keys its 422 under `documents.N`, which is the request field it
 * read its batch from; a promotion running the same publish inside its own
 * transaction keys it under `entries.N`, which is the field *its* caller sent
 * (§5.5). The index handed over is already the entry of the request, resolved
 * back through deduplication.
 */
export type FieldAt = (index: number) => string

/** What a publish keys its refusals under when nobody says otherwise. */
const documentsAt: FieldAt = (index) => `documents.${index}`

/**
 * What one publish or unpublish did inside a caller's transaction.
 *
 * Every side effect handed back rather than performed: the events, because they
 * must be raised *after* the commit and this runs inside it, and the outbox
 * items, because whose row they belong to depends on the caller — a publish
 * batch is one `content.published` delivery, and a promotion that both revives
 * and publishes is one delivery holding both (R1, R2).
 */
export type PublishInSessionResult = {
  results: PublishResult[]
  changed: PublishChangedEvent[]
  schemas: SchemaChangedEvent[]
  items: ContentItem[]
  schemaItems: { name: string; version: number | null }[]
}

/**
 * The three arguments that make a batch a publish rather than an unpublish.
 *
 * Handed out by an accessor rather than written as two free functions, because
 * that is what the code makes true: `decide` reaches for `this.versions`,
 * `this.documents`, `this.stateOf` and `this.refuseDangling`, and both of them
 * close over the `ctx` whose environment a refusal names. Freeing them would
 * mean passing the service and the context back in as parameters, which is the
 * same closure written out longhand and one more thing to keep in step.
 */
export type PublishBatchArgs = {
  type: Extract<SubscribableEvent, 'content.published'>
  decide: (state: TransitionState) => Transition
  check: (
    documents: DocumentDocument[],
    resolved: ResolvedTarget[],
    session: ClientSession,
    versionOf: VersionLookup,
  ) => Promise<void>
}

/**
 * Moving the pointer that decides what delivery serves.
 *
 * Separate from `DocumentsService` because the two write different things: the
 * write path appends content and never publishes it, and this one publishes
 * content and never changes a byte of it. Keeping them apart is what makes the
 * second half of that sentence checkable — nothing here writes to a version's
 * `content`, and nothing there writes to `publishedVersionId`.
 */
@Injectable()
export class PublishingService {
  private readonly logger = new Logger(PublishingService.name)

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  /**
   * Makes each document's current version the one delivery serves.
   *
   * One `now` for the whole batch, so a release publishing ten documents
   * produces one instant rather than ten a reader could fall between: the
   * previous version's interval closes at exactly the moment the new one's
   * opens, and "what was live at T" has one answer for the whole set.
   */
  async publish(ctx: ContentContext, targets: PublishTarget[]): Promise<PublishResult[]> {
    const { type, decide, check } = this.publishBatchArgs(ctx, COULD_NOT_PUBLISH)
    return this.apply(ctx, targets, COULD_NOT_PUBLISH, type, decide, check)
  }

  /**
   * The publish rules, for a caller that runs them itself.
   *
   * Public so a promotion publishing inside its own transaction passes the
   * *same* decision and the *same* check to `publishInSession` rather than a
   * second reading of §5.5 that could drift from this one. `message` is the
   * heading a mid-batch 422 carries and `at` is where it keys its fields, which
   * are the only two things a promotion says differently.
   */
  publishBatchArgs(
    ctx: ContentContext,
    message: string,
    at: FieldAt = documentsAt,
  ): PublishBatchArgs {
    return {
      type: 'content.published',
      decide: (state) => {
        const { document, now, session } = state
        const current = document.currentVersionId
        // A document exists before its first version only if a write failed
        // halfway; publishing nothing would clear what is live, so it answers.
        if (!current) {
          throw new FieldValidationException({ [document.key]: NOTHING_TO_PUBLISH }, state.message)
        }

        const version = state.versionOf(current)
        // A pointer at nothing is corruption rather than a request to fix: it
        // used to publish, moving the live pointer onto a version that is not
        // there and answering 200 with `version: null`.
        if (!version) this.refuseDangling(ctx, document, current)

        if (document.publishedVersionId?.equals(current)) {
          return {
            result: this.stateOf(document, version.number, version.publishedAt, 'unchanged'),
            changed: false,
          }
        }

        return {
          result: this.stateOf(document, version.number, now, 'published'),
          changed: true,
          item: { key: document.key, locale: document.locale, version: version.number },
          write: async () => {
            if (document.publishedVersionId) {
              await this.versions
                .updateOne(
                  { _id: document.publishedVersionId },
                  { unpublishedAt: now },
                  { session },
                )
                .exec()
            }
            // A version published, unpublished and published again reopens here:
            // the marks describe the interval that is current, not every interval
            // there has ever been.
            await this.versions
              .updateOne({ _id: current }, { publishedAt: now, unpublishedAt: null }, { session })
              .exec()
            // `refs` alongside the pointer, and taken from the row as it
            // stands: the current version is what goes live, and `refs` was
            // derived from that very body on save — so at this instant the two
            // are the same keys, with no second derivation and no schema read.
            await this.documents
              .updateOne(
                { _id: document._id },
                { publishedVersionId: current, publishedRefs: document.refs },
                { session },
              )
              .exec()
          },
        }
      },
      // The two things a publish checks that an unpublish does not: that each
      // entry naming a version still names the current draft, and that content
      // about to be served matches the schema that will be serving it. The
      // first is a no-op for a caller whose targets carry no `version` — a
      // promotion's never do — and comes along because both callers run the
      // same check rather than two readings of it.
      check: async (documents, resolved, session, versionOf) => {
        assertReviewedVersions(documents, resolved, versionOf)
        await this.assertPublishable(ctx, documents, resolved, session, message, at)
      },
    }
  }

  /**
   * Takes each document out of delivery, leaving its history intact.
   *
   * The version keeps its `publishedAt` and gains an `unpublishedAt`, so a read
   * at a past instant still finds what was live then — unpublishing is a
   * statement about now, not a claim that the content was never served.
   *
   * Nothing is measured on the way down, which is the same accepted limitation
   * as the publish check being one-directional: taking a default locale out of
   * delivery can leave translations live over nothing, and they will serve a
   * hole where the fallback was. Checking it would mean reading every locale of
   * every key of the batch to refuse an action whose whole purpose is to take
   * content down — so the route description says so instead.
   */
  async unpublish(ctx: ContentContext, targets: PublishTarget[]): Promise<PublishResult[]> {
    return this.apply(ctx, targets, COULD_NOT_UNPUBLISH, 'content.unpublished', (state) => {
      const { document, now, session } = state
      const published = document.publishedVersionId
      if (!published) {
        return {
          result: this.stateOf(document, null, null, 'unchanged'),
          changed: false,
        }
      }

      return {
        result: this.stateOf(document, null, null, 'unpublished'),
        changed: true,
        // The number that *was* served (§4.2). `null` only for a pointer at a
        // version that had gone, which the unpublish still clears.
        item: {
          key: document.key,
          locale: document.locale,
          version: state.versionOf(published)?.number ?? null,
        },
        write: async () => {
          await this.versions
            .updateOne({ _id: published }, { unpublishedAt: now }, { session })
            .exec()
          // Nothing is served, so nothing is referenced from what is served.
          await this.documents
            .updateOne(
              { _id: document._id },
              { publishedVersionId: null, publishedRefs: [] },
              { session },
            )
            .exec()
        },
      }
    })
  }

  /**
   * The publish, up to the moment it would write, then undone.
   *
   * Every check the real publish runs — the batch loaded the same way, the
   * same `assertPublishable` — inside a transaction that is always aborted.
   * That is deliberate rather than lazy: a summary built from a *different*
   * set of checks would sooner or later promise a publish the publish then
   * refuses. The cost is one aborted transaction, which is cheaper than being
   * wrong.
   *
   * Refusals that are not about the content — a key that names nothing, a
   * folder a sync source owns, a document with no version — are thrown, as the
   * publish throws them: they are answers to "may I ask?", not to "what would
   * happen?".
   */
  async dryRun(ctx: ContentContext, targets: PublishTarget[]): Promise<DryRun> {
    const resolved = resolveTargets(ctx, targets, COULD_NOT_PUBLISH)
    await assertMayWriteAll(
      this.folders,
      ctx,
      resolved.map((target) => target.parsed),
    )

    const session = await this.connection.startSession()
    let out: DryRun | null = null
    try {
      await session.withTransaction(async () => {
        const { documents, versionOf } = await this.load(ctx, resolved, COULD_NOT_PUBLISH, session)
        let problems: FieldErrors = {}
        // Only the summary asks for these: the publish itself refuses with a
        // 422 and has nothing to link from.
        const report: BlockerTargets = { targets: new Map() }
        try {
          await this.assertPublishable(
            ctx,
            documents,
            resolved,
            session,
            COULD_NOT_PUBLISH,
            documentsAt,
            report,
          )
        } catch (error) {
          if (!(error instanceof FieldValidationException)) throw error
          problems = (error.getResponse() as FieldErrorBody).fields
        }
        const results = documents.map((document) => {
          const current = document.currentVersionId
          if (!current) {
            throw new FieldValidationException(
              { [document.key]: NOTHING_TO_PUBLISH },
              COULD_NOT_PUBLISH,
            )
          }
          const version = versionOf(current)
          if (!version) this.refuseDangling(ctx, document, current)
          const live = document.publishedVersionId?.equals(current) ?? false
          return this.stateOf(
            document,
            version.number,
            live ? version.publishedAt : null,
            live ? 'unchanged' : 'published',
          )
        })
        out = { results, problems, targets: Object.fromEntries(report.targets) }
        throw new DryRunRollback()
      })
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error
    } finally {
      await session.endSession()
    }
    if (out === null) throw new Error('dryRun: the transaction callback did not run')
    return out
  }

  /**
   * The version that was live at `at`, or the one live now when `at` is null.
   *
   * `publishedAt <= at` is inclusive and `unpublishedAt > at` is exclusive, and
   * the pair has to be exactly that way round: a publish closes one interval and
   * opens another at the same instant, so two inclusive bounds would return both
   * versions at that instant and two exclusive ones would return neither.
   *
   * `null` — "now" — reads the document's pointer rather than comparing against
   * the clock, because "now" is a fact the row already records and asking the
   * timeline would make a delivery read depend on how far the reader's clock
   * has drifted from the publisher's.
   */
  async versionAt(
    documentId: Types.ObjectId,
    at: Date | null,
  ): Promise<DocumentVersionDocument | null> {
    if (!at) {
      const document = await this.documents
        .findById(documentId)
        .select({ publishedVersionId: 1 })
        .exec()
      return this.publishedVersion(document?.publishedVersionId ?? null)
    }
    return (
      this.versions
        .findOne({
          documentId,
          publishedAt: { $ne: null, $lte: at },
          $or: [{ unpublishedAt: null }, { unpublishedAt: { $gt: at } }],
        })
        // Newest first: a version republished after an earlier one still holds
        // the interval, and the tie-break must never be insertion order.
        .sort({ publishedAt: -1 })
        .exec()
    )
  }

  /**
   * The same answer for a document named the way a request names it.
   *
   * The delivery API has a key and a locale, never an id, and a deleted
   * document serves nothing however much of it was once published — so the
   * lookup that resolves the one carries the check for the other.
   *
   * Deletion is an event on the same timeline as a publish, and it is read the
   * same way. A document deleted on Wednesday was genuinely live on Tuesday,
   * and a read of Tuesday that hid it would answer a question nobody asked —
   * so `at` before the deletion still serves it. A read at or after the
   * deletion does not: `?at=<now>` must not be a way around a delete, which is
   * exactly what ignoring `deletedAt` whenever `at` was given would make it.
   */
  async versionAtByKey(
    projectId: IdLike,
    envId: IdLike,
    key: string,
    locale: string,
    at: Date | null,
  ): Promise<DocumentVersionDocument | null> {
    const document = await this.documents
      .findOne({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale,
        // "Now" is the pointer on the row, so a deleted document is excluded by
        // the query itself. A historical read loads the row either way and
        // compares the two instants below.
        ...(at ? {} : { deletedAt: null }),
      })
      .select({ publishedVersionId: 1, deletedAt: 1 })
      .exec()
    if (!document) return null
    // Not `versionAt(document._id, at)` for the "now" case: the pointer this
    // lookup already read is the whole answer, and re-reading the row on every
    // delivery request would double the cost of the most common read there is.
    if (!at) return this.publishedVersion(document.publishedVersionId)
    // Inclusive, like every other bound on this timeline: the instant of the
    // deletion is the first instant at which the key serves nothing.
    if (document.deletedAt && at.getTime() >= document.deletedAt.getTime()) return null
    return this.versionAt(document._id, at)
  }

  /**
   * The document's **current** version — the draft — for a key and locale.
   *
   * `versionAtByKey`'s twin, and deliberately not a flag on it: that method's
   * whole subject is the publish timeline (`at`, `unpublishedAt`, the
   * inclusive deletion bound), and none of it applies here. A draft has no
   * interval; there is one current version and it is the one the row points at.
   *
   * A soft-deleted document serves nothing, in a preview as in a published
   * read: the row is kept so the key can come back, not so a token can open it.
   */
  async currentVersionByKey(
    projectId: IdLike,
    envId: IdLike,
    key: string,
    locale: string,
  ): Promise<DocumentVersionDocument | null> {
    const document = await this.documents
      .findOne({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale,
        deletedAt: null,
      })
      .select({ currentVersionId: 1 })
      .exec()
    if (!document?.currentVersionId) return null
    return this.versions.findById(document.currentVersionId).exec()
  }

  /** The version a pointer names, or null for a document serving nothing. */
  private publishedVersion(id: Types.ObjectId | null): Promise<DocumentVersionDocument | null> {
    return id ? this.versions.findById(id).exec() : Promise.resolve(null)
  }

  /** One `PublishResult`, so both directions describe a document the same way. */
  private stateOf(
    document: DocumentDocument,
    version: number | null,
    publishedAt: Date | null,
    status: PublishStatus,
  ): PublishResult {
    return { key: document.key, locale: document.locale, version, publishedAt, status }
  }

  /**
   * Load, check, decide, write — the half of a publish that belongs inside a
   * transaction, and nothing else (R2).
   *
   * Extracted so a promotion can publish in the *same* transaction it wrote in
   * (§5.5): a release is one instant on the target's timeline, and a publish
   * that opened a second session would put the drafts and their going live on
   * two sides of a commit boundary.
   *
   * It writes no outbox row and raises no event. `apply` is its first caller
   * and does both; `PromotionService` is the second and merges the items into
   * its own rows.
   */
  async publishInSession(
    session: ClientSession,
    ctx: ContentContext,
    targets: PublishTarget[],
    now: Date,
    message: string,
    type: Extract<SubscribableEvent, 'content.published' | 'content.unpublished'>,
    decide: (state: TransitionState) => Transition,
    check?: (
      documents: DocumentDocument[],
      resolved: ResolvedTarget[],
      session: ClientSession,
      versionOf: VersionLookup,
    ) => Promise<void>,
  ): Promise<PublishInSessionResult> {
    const resolved = resolveTargets(ctx, targets, message)
    const results: PublishResult[] = []
    const changed: PublishChangedEvent[] = []
    const schemas: SchemaChangedEvent[] = []
    const items: ContentItem[] = []
    const schemaItems: { name: string; version: number | null }[] = []

    const { documents, versionOf } = await this.load(ctx, resolved, message, session)
    // Before the first write: every document is checked against the batch as a
    // whole, so a release is refused entire rather than applied up to the first
    // problem.
    // `load` builds `documents` in target order and refuses the batch if any of
    // them is missing, so the two lists line up entry for entry.
    await check?.(documents, resolved, session, versionOf)
    for (const document of documents) {
      const transition = decide({ document, now, session, versionOf, message })
      await transition.write?.()
      results.push(transition.result)
      if (!transition.changed) continue
      changed.push({
        projectId: ctx.project._id.toString(),
        envId: ctx.environment._id.toString(),
        key: document.key,
        locale: document.locale,
      })
      items.push(transition.item)
      const name = schemaNameOf(document.key)
      if (name === null) continue
      schemas.push({
        projectId: ctx.project._id.toString(),
        envId: ctx.environment._id.toString(),
        name,
      })
      // A schema in a publish batch went live at `version`; in an unpublish
      // batch it stopped being served, which is `null`.
      schemaItems.push({
        name,
        version: type === 'content.published' ? transition.item.version : null,
      })
    }
    return { results, changed, schemas, items, schemaItems }
  }

  /**
   * The shape both directions share: settle the input, check the policy, load
   * everything, decide document by document, commit, then announce.
   *
   * The batch is one transaction because a release is one decision — a promotion
   * that published four pages of five and reported an error would leave a site
   * half-updated with no way to say which half. The events go out only after the
   * commit: a listener invalidating a cache on an aborted transaction would
   * cause a re-read of content that never changed, and a listener that *wrote*
   * would be acting on a fact the database rejected.
   */
  private async apply(
    ctx: ContentContext,
    targets: PublishTarget[],
    message: string,
    type: Extract<SubscribableEvent, 'content.published' | 'content.unpublished'>,
    decide: (state: TransitionState) => Transition,
    check?: (
      documents: DocumentDocument[],
      resolved: ResolvedTarget[],
      session: ClientSession,
      versionOf: VersionLookup,
    ) => Promise<void>,
  ): Promise<PublishResult[]> {
    const resolved = resolveTargets(ctx, targets, message)
    await assertMayWriteAll(
      this.folders,
      ctx,
      resolved.map((target) => target.parsed),
    )

    const now = new Date()
    const session = await this.connection.startSession()
    let results: PublishResult[] = []
    let changed: PublishChangedEvent[] = []
    let schemas: SchemaChangedEvent[] = []
    let enqueued = 0

    try {
      await session.withTransaction(async () => {
        // Reset rather than appended to: `withTransaction` runs the callback
        // again on a transient error, and a second run must not report the
        // first one's results twice — nor write its rows twice.
        enqueued = 0
        const applied = await this.publishInSession(
          session,
          ctx,
          targets,
          now,
          message,
          type,
          decide,
          check,
        )
        results = applied.results
        changed = applied.changed
        schemas = applied.schemas

        // After the last write of the transaction (§5): one row per matching
        // subscription for the batch, and one more for its schemas. Inside the
        // callback, so a retry re-runs the insert with the rest.
        if (applied.items.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type,
            occurredAt: now,
            data: { items: applied.items },
          })
        }
        if (applied.schemaItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'schema.published',
            occurredAt: now,
            data: { items: applied.schemaItems },
          })
        }
      })
    } finally {
      await session.endSession()
    }

    // The nudge, after the commit and beside the events: the rows are there
    // whether or not the worker hears this, so nothing waits on it.
    if (enqueued > 0) this.outbox.wake()
    // Awaited, one document at a time: the response is the caller's evidence
    // that the change is live, and `emit` would let it beat the cache
    // invalidation to the wire — a window in which a reader who saw the 200
    // could still be served the old copy. `emitAsync` closes it. Nothing here
    // can fail the publish: `@nestjs/event-emitter` wraps every `@OnEvent`
    // listener in a try/catch, so a broken subscriber logs and is skipped
    // rather than rejecting a transaction that has already committed.
    for (const event of changed) await this.events.emitAsync(PUBLISH_CHANGED, event)
    // Alongside, and after the commit for the same reason: what a schema means
    // in `published` mode has just changed, and every validator compiled from
    // it — or from something that `$ref`s it — is a rule this environment no
    // longer has.
    for (const event of schemas) await this.events.emitAsync(SCHEMA_CHANGED, event)
    return results
  }

  /**
   * The one answer for a document whose `currentVersionId` names nothing.
   *
   * Shared by the two places that can notice it, so the log line a person
   * repairs the row from is written the same way whichever of them got there
   * first.
   */
  private refuseDangling(
    ctx: ContentContext,
    document: DocumentDocument,
    current: Types.ObjectId,
  ): never {
    this.logger.error(
      `Publish refused: ${document.key}@${document.locale} in ${ctx.project.slug}/` +
        `${ctx.environment.key} points at version ${String(current)}, which does not exist`,
    )
    throw new DanglingVersionException()
  }

  /**
   * Every json document of the batch, checked against the schema that will be
   * serving it once this transaction commits (§3.1).
   *
   * Two different checks, because a json document is one of two things. A
   * schema document is checked for its *references*: §2.1 accepts a schema
   * naming one that does not exist yet, because the two often arrive in one
   * push, and this is the moment that stops becoming permanent — delivery must
   * never be able to reach an unresolvable schema. Everything else is checked
   * against the published version of the schema it is bound to.
   *
   * The binding itself is read from the *current* folder settings, not the
   * published ones: `effectiveSchema` is what the dashboard shows beside the
   * document and what its last save was measured against, and a publish that
   * quietly used a different binding would refuse — or accept — a body for a
   * reason nobody could see. Only the schema *version* is a question about what
   * is live.
   *
   * A document in a locale other than the project's default is measured
   * against the body a reader will be served — its own over the default
   * locale's *published* one (§4.9) — because publishing a translation over a
   * default locale that is still a draft would put a hole live exactly where
   * the fallback was meant to be. A default locale being made live in the same
   * batch is that base, for the reason `alsoPublishing` exists.
   *
   * Every failure in the batch is collected before any of them is raised, for
   * the reason `load` gives about missing keys: a release is a list somebody
   * assembled, and being told about its problems one round trip at a time is
   * the slowest possible way to fix them.
   */
  private async assertPublishable(
    ctx: ContentContext,
    documents: DocumentDocument[],
    resolved: ResolvedTarget[],
    session: ClientSession,
    message: string,
    at: FieldAt = documentsAt,
    report?: BlockerTargets,
  ): Promise<void> {
    const publishable = documents.filter((document) => document.type === 'json')
    if (publishable.length === 0) return

    const versionIds = publishable
      .map((document) => document.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ content: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

    // In the session, because a caller may have written a folder's `_index` in
    // the transaction this check runs inside: a promotion that installs
    // `landing/_index` and publishes the bodies under it in one call has to
    // measure them against the default it is establishing, exactly as the draft
    // half of that same call already did (§5.5). Uncommitted `_index` rows are
    // invisible to a read outside the session, so without it the same batch
    // would be checked under two different bindings. A no-op for `apply`, which
    // writes no `_index` of its own.
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      publishable.map((document) => document.key),
      ctx.project.defaultLocale,
      'current',
      session,
    )
    // The schemas this very call is making live, so a batch that publishes a
    // schema and the pages under it measures those pages against the schema it
    // is about to serve rather than the one it is replacing.
    const alsoPublishing = new Set(
      documents
        .map((document) => schemaNameOf(document.key))
        .filter((name): name is string => name !== null),
    )

    const bases = await this.publishedBases(ctx, publishable, session)
    // The batch's own documents by identity, so a page and its translation
    // published together are one decision: the base is the body this very call
    // is about to make live, exactly as `alsoPublishing` treats the schemas it
    // is publishing. Without it, publishing the pair in one action would be
    // refused for a field the same action was supplying.
    const batchByIdentity = new Map(
      documents.map((document) => [identityOf(document.key, document.locale), document]),
    )

    const fields: FieldErrors = {}
    const needed: NeededTarget[] = []
    const live = new Map<string, boolean>()
    // One cache for the batch, exactly as a push has: a release of two hundred
    // pages in one folder is two hundred documents bound to *one* schema, and
    // without it each of them costs two reads and — because `alsoPublishing`
    // deliberately skips the process cache — an ajv compile, all inside the
    // transaction. The key is `${mode}:${name}`, which is well defined here:
    // every read happens in this session, and `alsoPublishing` is the same set
    // throughout.
    const cache = newSchemaBatchCache()
    for (const [index, document] of documents.entries()) {
      if (document.type !== 'json' || !document.currentVersionId) continue
      // Before the body is measured, because there is no body: a pointer at a
      // version that is not there would be validated as `undefined` and could
      // collect a 422 naming a field nobody can supply — which is the opposite
      // of what the answer means. `decide` raises the same 500 a step later;
      // this is the first place that can see it.
      if (!contentOf.has(String(document.currentVersionId))) {
        this.refuseDangling(ctx, document, document.currentVersionId)
      }
      const content = contentOf.get(String(document.currentVersionId))
      // The entry of the *request*, not the position after deduplication —
      // and named the way this batch's *caller* named it (§5.5).
      const entryAt = at(resolved[index]?.index ?? index)

      const defines = schemaNameOf(document.key)
      if (defines !== null) {
        for (const ref of bareRefsIn(content)) {
          if (alsoPublishing.has(ref.name)) continue
          if (!live.has(ref.name)) {
            live.set(
              ref.name,
              (await this.schemas.schemaOf(ctx, ref.name, 'published', session)) !== null,
            )
          }
          if (live.get(ref.name)) continue
          const path = `${entryAt}.content.${ref.path.join('.')}`
          fields[path] ??= publishSchemaFirst(ref.name)
          // The schema is a document too, and a batch may carry it.
          report?.targets.set(path, `${SCHEMAS_PREFIX}${ref.name}`)
        }
        continue
      }

      // What a reader will be served is the default locale's body with this
      // locale's over it (§4.9), and the *binding* is that row's too: a schema
      // binds a key, not a locale, so a translation that names none of its own
      // is measured against whatever the key is bound to. The batch's own
      // default-locale entry first, for the reason `alsoPublishing` exists — a
      // page and its translation published together are one decision.
      const inBatch = batchByIdentity.get(identityOf(document.key, ctx.project.defaultLocale))
      // Both halves of that row, never its `schemaName` alone: a default-locale
      // row bound only by the component its own body was written under binds
      // its translations to that component too, and reading half of it
      // published a translation raw that the row beside it had sanitised.
      const keyBinding: KeyBinding = inBatch
        ? { schemaName: inBatch.schemaName ?? null, boundSchema: inBatch.boundSchema ?? null }
        : (bases.get(document.key)?.binding ?? NO_KEY_BINDING)
      const { effectiveSchema } = effectiveSchemaOf(
        {
          key: document.key,
          type: document.type,
          schemaName: document.schemaName ?? null,
          boundSchema: document.boundSchema ?? null,
        },
        settings.get(document.key)?.defaultSchema ?? null,
        keyBinding,
      )
      if (effectiveSchema === null) continue

      // The second gate, and the only one that can catch a body whose schema
      // moved under it: a field that was text on Monday and `richtext` on
      // Tuesday was saved without ever meeting the sanitiser, and so was every
      // body stored before its folder gained a default schema. Publish is
      // already where a body is re-measured against what will be serving it
      // (§8.2), so it is where this belongs too.
      //
      // The stored version is rewritten rather than a clean copy served: what
      // delivery serves is the version this call is about to point at, so
      // sanitising a local copy would change nothing. The hash is taken after,
      // over what is now stored, which is what keeps `If-Match` and the
      // dashboard's echo honest. Sanitising is idempotent, so the ordinary
      // case is a body that comes back identical and no write at all.
      const stored = sanitiseAt(
        content,
        await this.schemas.richtextPaths(scopeOf(ctx), effectiveSchema, 'published', {
          session,
          cache,
          alsoPublishing,
        }),
      )
      if (stored !== content && document.currentVersionId) {
        await this.versions
          .updateOne(
            { _id: document.currentVersionId },
            { content: stored, contentHash: contentHash(stored) },
            { session },
          )
          .exec()
        // So a translation merging over this body in the same batch sees what
        // was actually stored.
        contentOf.set(String(document.currentVersionId), stored)
        // And the label that was derived from it. `documents.preview` is
        // extracted from the content on every save, so a body rewritten here
        // and not relabelled would keep markup the version no longer holds —
        // the listing, the picker and the validate report would all draw a
        // label out of a body that is gone. One field beside the hash write.
        const preview = previewOf(
          stored,
          await this.schemas.previewFieldFor(scopeOf(ctx), effectiveSchema, 'published', {
            session,
            cache,
            alsoPublishing,
          }),
        )
        if (preview !== (document.preview ?? null)) {
          document.preview = preview
          await this.documents
            .updateOne({ _id: document._id }, { $set: { preview } }, { session })
            .exec()
        }
      }

      // The default locale is its own body.
      const batched = inBatch?.currentVersionId ?? null
      // A key with no default-locale row at all has nothing to inherit from,
      // which is what `mergedBody` answers `null` fallbacks to; a row that
      // exists but has published nothing is a base of `{}`, so a missing field
      // is reported as inherited from it.
      // The same set the save refused a shared field for, in the mode this
      // surface serves under: what a reader gets at a shared path is the
      // default locale's value, and a body stored before the flag was set
      // resolves that way too (§5).
      const shared = await this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'published', {
        session,
        cache,
        alsoPublishing,
      })
      // A plural falls back as one, so the body measured is the one a reader
      // of this locale will be served.
      const whole = await this.schemas.wholePaths(scopeOf(ctx), effectiveSchema, 'published', {
        session,
        cache,
        alsoPublishing,
      })
      const served: ResolvedBody =
        document.locale === ctx.project.defaultLocale
          ? { body: stored, fallbacks: null }
          : mergedBody(
              batched !== null || hasLiveBase(bases, document.key),
              batched !== null ? contentOf.get(String(batched)) : bases.get(document.key)?.content,
              stored,
              shared,
              whole,
            )
      const body = served.body

      const check = await this.schemas.check(ctx, effectiveSchema, 'published', body, {
        session,
        cache,
        alsoPublishing,
      })
      // What a widget says about the served body that ajv cannot, attributed
      // the way ajv's answers are. Before them, so ajv's sentence wins a path
      // both have something to say about.
      if (check.outcome === 'ok' || check.outcome === 'invalid') {
        const widgets = await this.schemas.checkWidgets(
          ctx,
          effectiveSchema,
          'published',
          { merged: body, stored, locale: document.locale },
          { session, cache, alsoPublishing },
        )
        for (const [field, text] of Object.entries(
          attributeFallbacks(widgets, stored, served.fallbacks, ctx.project.defaultLocale),
        )) {
          fields[`${entryAt}.${field}`] = text
        }
      }
      switch (check.outcome) {
        case 'ok':
          break
        case 'missing':
          fields[`${entryAt}.schema`] = publishSchemaFirst(effectiveSchema)
          // The schema is a document too, and a batch may carry it.
          report?.targets.set(`${entryAt}.schema`, `${SCHEMAS_PREFIX}${effectiveSchema}`)
          break
        case 'broken':
          fields[`${entryAt}.schema`] = brokenSchema(effectiveSchema)
          break
        case 'invalid':
          // Attributed before the entry prefix goes on: a translation refused
          // for a field only the default locale can supply says so, rather than
          // naming an input the release's author does not have.
          for (const [field, text] of Object.entries(
            attributeFallbacks(check.fields, stored, served.fallbacks, ctx.project.defaultLocale),
          )) {
            fields[`${entryAt}.${field}`] = text
          }
          break
      }

      // A link's `ref` is the same promise as a typed reference — the route
      // descriptions say it names a *live* json document — and it is in
      // `refs[]` for the same reason. It is not a `{ "$ref": … }`, so
      // `collectReferences` cannot see it and it has to be collected from the
      // schema's link paths (§8.4). Before the `properties` shortcut below: a
      // body whose only pointer is a link has no reference properties at all.
      for (const reference of linkRefsOf(
        body,
        await this.schemas.linkPaths(scopeOf(ctx), effectiveSchema, 'published', {
          session,
          cache,
          alsoPublishing,
        }),
      )) {
        needed.push({
          at: `${entryAt}.${referenceField(reference.path)}`,
          key: reference.key,
          locale: document.locale,
        })
      }

      // Where the schema marked a reference, what it points at has to be
      // something delivery can reach: a page published over a component that
      // is still a draft would serve a hole where the component goes.
      const properties = await this.schemas.referenceProperties(ctx, effectiveSchema, 'published', {
        session,
        cache,
        alsoPublishing,
      })
      if (properties.length === 0) continue
      // The same body: a reference a translation inherits is one delivery will
      // inline, so it has to have a live target too.
      for (const reference of collectReferences(body)) {
        if (referenceNameAt(properties, reference.path, body) === null) continue
        needed.push({
          at: `${entryAt}.${referenceField(reference.path)}`,
          key: reference.key,
          locale: document.locale,
        })
      }
    }

    // One query for every reference in the batch, after the loop rather than
    // inside it: a release of two hundred pages pointing at the same handful of
    // components must not be two hundred round trips inside the transaction.
    await this.assertTargetsLive(ctx, needed, documents, session, fields, report)

    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, message)
  }

  /**
   * The default locale's *published* body for every translated document in the
   * batch, by key.
   *
   * What is live, because that is what a reader merging over it will get: a
   * translation published over an unpublished default locale would go live with
   * a hole exactly where the fallback was supposed to be. Two queries for the
   * whole batch, like every other read here — a release of two hundred
   * translations must not be two hundred round trips inside the transaction.
   *
   * `defaultLocaleBodies` is the same reader a save and the validate report
   * use, asked for the other pointer: the three surfaces are contractually
   * required to resolve a translation the same way (§4.9).
   */
  private async publishedBases(
    ctx: ContentContext,
    documents: DocumentDocument[],
    session: ClientSession,
  ): Promise<LocaleBases> {
    const defaultLocale = ctx.project.defaultLocale
    return defaultLocaleBodies(
      { documents: this.documents, versions: this.versions },
      ctx,
      [...new Set(documents.filter((doc) => doc.locale !== defaultLocale).map((doc) => doc.key))],
      'published',
      session,
    )
  }

  /**
   * Every typed reference of the batch, checked against what will be live once
   * this transaction commits.
   *
   * Batch-aware for the reason `alsoPublishing` is: a release is one decision,
   * so a page and the component it points at may go live together, and a check
   * that only looked at `publishedVersionId` would force two publishes in a
   * fixed order for what an editor did in one action.
   *
   * The target is resolved exactly as a save resolved it — the referrer's
   * locale, then the project's default — so a reference accepted on Tuesday is
   * not refused on Wednesday for reading a different row.
   */
  private async assertTargetsLive(
    ctx: ContentContext,
    needed: NeededTarget[],
    batch: DocumentDocument[],
    session: ClientSession,
    fields: FieldErrors,
    report?: BlockerTargets,
  ): Promise<void> {
    if (needed.length === 0) return
    const defaultLocale = ctx.project.defaultLocale
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        key: { $in: [...new Set(needed.map((entry) => entry.key))] },
        locale: { $in: [...new Set([defaultLocale, ...needed.map((entry) => entry.locale)])] },
      })
      .select({ key: 1, locale: 1, publishedVersionId: 1 })
      .session(session)
      .lean<{ key: string; locale: string; publishedVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const byIdentity = new Map(rows.map((row) => [identityOf(row.key, row.locale), row]))
    const publishing = new Set(batch.map((document) => identityOf(document.key, document.locale)))

    for (const entry of needed) {
      const target =
        byIdentity.get(identityOf(entry.key, entry.locale)) ??
        byIdentity.get(identityOf(entry.key, defaultLocale))
      // Deleted since the save that accepted it: the same sentence that save
      // would have used, because it is the same problem.
      if (!target) {
        fields[entry.at] ??= noDocumentAt(entry.key)
        report?.targets.set(entry.at, entry.key)
        continue
      }
      if (target.publishedVersionId) continue
      if (publishing.has(identityOf(target.key, target.locale))) continue
      fields[entry.at] ??= publishTargetFirst(entry.key)
      report?.targets.set(entry.at, entry.key)
    }
  }

  /**
   * Every document of the batch and every version it might need, in two
   * queries, in the order the caller asked for them.
   *
   * Every missing key is reported at once rather than one per attempt: a
   * release is a list somebody assembled, and being told about its typos one
   * round trip at a time is the slowest possible way to fix them.
   */
  private async load(
    ctx: ContentContext,
    targets: ResolvedTarget[],
    message: string,
    session: ClientSession,
  ): Promise<{ documents: DocumentDocument[]; versionOf: VersionLookup }> {
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.parsed.key, locale: target.locale })),
      })
      .session(session)
      .exec()

    const byIdentity = new Map(rows.map((row) => [identityOf(row.key, row.locale), row]))
    const documents: DocumentDocument[] = []
    const missing: Record<string, string> = {}
    for (const target of targets) {
      const found = byIdentity.get(identityOf(target.parsed.key, target.locale))
      if (found) documents.push(found)
      else missing[target.parsed.key] = NOT_FOUND
    }
    if (Object.keys(missing).length > 0) throw new FieldValidationException(missing, message)

    // The current version of each, and the published one where it differs:
    // publishing reports the number it made live, an already-live document
    // reports when it went live, and an unpublish names the number that was
    // being served.
    const ids = [
      ...new Set(
        documents
          .flatMap((document) => [document.currentVersionId, document.publishedVersionId])
          .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
          .map(String),
      ),
    ].map((id) => new Types.ObjectId(id))
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, publishedAt: 1 })
          .session(session)
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    return { documents, versionOf: (id) => byId.get(String(id)) ?? null }
  }
}

/**
 * Where a check writes the key each refusal it raises is about.
 *
 * `assertTargetsLive` fills it for a reference to something not live, and
 * `assertPublishable` for a schema that has to go first — the schema is a
 * document, and a batch that carries it has satisfied the blocker.
 */
type BlockerTargets = { targets: Map<string, string> }

/** One reference a batch has to find a live target for, and where to say so. */
type NeededTarget = {
  /** The field path the refusal is reported at, entry of the request included. */
  at: string
  key: string
  /** The referrer's locale, which is where the fallback starts. */
  locale: string
}

/**
 * The current version of a document in the batch, looked up by id.
 *
 * @internal Exported only because `PublishBatchArgs` names it. A caller
 * assembles a publish through `publishBatchArgs`; building a `decide` or a
 * `check` of its own is what that function exists to prevent.
 */
export type VersionLookup = (
  id: Types.ObjectId,
) => Pick<DocumentVersion, 'number' | 'publishedAt'> | null

/**
 * What one document's decision is made from.
 *
 * @internal Exported only because `PublishBatchArgs` names it. A caller
 * assembles a publish through `publishBatchArgs`; building a `decide` or a
 * `check` of its own is what that function exists to prevent.
 */
export type TransitionState = {
  document: DocumentDocument
  now: Date
  session: ClientSession
  versionOf: VersionLookup
  /** The heading a 422 raised mid-batch carries. */
  message: string
}

/**
 * What to report for a document, and the writes — if any — that earn it.
 *
 * A union on `changed` rather than one shape with an optional `item`: only a
 * document whose live pointer moved goes into the batch a `content.published`
 * or `content.unpublished` row carries (§4.2), so only that branch has an item
 * to give, and the narrowing is what says so at the call site.
 *
 * @internal Exported only because `PublishBatchArgs` names it. A caller
 * assembles a publish through `publishBatchArgs`; building a `decide` or a
 * `check` of its own is what that function exists to prevent.
 */
export type Transition =
  | {
      result: PublishResult
      /** This document's live pointer did not move: no event, no webhook item. */
      changed: false
      write?: () => Promise<void>
    }
  | {
      result: PublishResult
      /** This document's `publish.changed` event goes out. */
      changed: true
      /** What the webhook row says about it: the number now served, or the one that was. */
      item: ContentItem
      write?: () => Promise<void>
    }

/**
 * Every entry that named a version the draft has moved past, refused together,
 * before any write.
 *
 * Inside the transaction rather than against the summary the person read: a
 * preview is not authorisation, and the only moment at which "this is still the
 * version you reviewed" is a fact is the one the pointer moves in. The whole
 * batch is named at once for the reason every other refusal here is: a release
 * is a list somebody assembled.
 */
function assertReviewedVersions(
  documents: DocumentDocument[],
  resolved: ResolvedTarget[],
  versionOf: VersionLookup,
): void {
  const stale: string[] = []
  documents.forEach((document, index) => {
    const expected = resolved[index]?.version
    if (expected === undefined) return
    const current = document.currentVersionId
      ? (versionOf(document.currentVersionId)?.number ?? null)
      : null
    if (current === expected) return
    stale.push(
      `Version ${expected} of "${document.key}" (${document.locale}) is no longer the current ` +
        `draft; it is ${current === null ? 'gone' : `version ${current}`} now.`,
    )
  })
  if (stale.length > 0) {
    throw new WriteConflictException(`${stale.join(' ')} Refresh the summary and publish again.`)
  }
}

/**
 * The batch as keys and locales this project actually has, deduplicated.
 *
 * Named twice in one batch is a slip with an obvious intent rather than an
 * error — but it must not be published twice, because the second pass would
 * see its own work and close the interval it had just opened.
 */
function resolveTargets(
  ctx: ContentContext,
  targets: PublishTarget[],
  message: string,
): ResolvedTarget[] {
  const seen = new Set<string>()
  const resolved: ResolvedTarget[] = []
  for (const [index, target] of targets.entries()) {
    const parsed = parseRequestKey(target.key, message)
    const locale = resolveLocale(ctx.project, target.locale, message)
    const identity = identityOf(parsed.key, locale)
    if (seen.has(identity)) continue
    seen.add(identity)
    // The *first* entry that named it: that is the one a caller reading the
    // answer beside their request will find.
    resolved.push({
      parsed,
      locale,
      index,
      ...(target.version === undefined ? {} : { version: target.version }),
    })
  }
  return resolved
}
