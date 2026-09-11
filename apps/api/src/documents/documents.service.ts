import { Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Connection, Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import {
  brokenSchema,
  isSchemaKey,
  noSuchSchema,
  SCHEMA_HAS_NO_SCHEMA,
  SCHEMA_NEEDS_JSON,
  schemaNameOf,
  schemaWillNotCompile,
  typeNameKeyOf,
  typeNameOf,
} from '../schemas/schema-key'
import { SCHEMA_CHANGED, type SchemaChangedEvent } from '../schemas/schemas.events'
import {
  forgetSchemaBatchCache,
  SchemasService,
  type SchemaBatchCache,
} from '../schemas/schemas.service'
import { contentHash } from './content-hash'
import type { ContentContext } from './context'
import { FOLDER_SETTINGS_CHANGED, type FolderSettingsChangedEvent } from './folders.events'
import { FoldersService, type EffectiveFolderSettings } from './folders.service'
import { assertSchemaDocument, COULD_NOT_SAVE, parseRequestKey, resolveLocale } from './inputs'
import { indexFolderOf, type ParsedKey } from './key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from './publishing.events'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { assertMayWrite } from './sync-source'
import { effectiveSchemaOf, toDocumentView, withContent, type DocumentView } from './views'

/** What a `PUT` asks for, once the controller has parsed the body. */
export type UpsertInput = {
  key: string
  locale?: string
  type: string
  /** Optional only in the type: an absent body is a 422 on `content`. */
  content?: unknown
  /** Absent means "leave as it is"; `null` clears the title. */
  title?: string | null
  order?: number
  tags?: string[]
  /** Absent means "leave as it is"; `null` goes back to inheriting. */
  searchable?: boolean | null
  /** The schema to bind to. Absent leaves it; `null` goes back to the folder. */
  schema?: string | null
  message?: string
}

/**
 * A write whose input has been settled: the key parsed, the locale resolved and
 * the body checked against the type it claims.
 *
 * Separate from `UpsertInput` because a batch has to do all of this for every
 * entry *before* it writes any of them — the point at which a caller can still
 * be told about all their typos at once, rather than one transaction at a time.
 */
export type PreparedWrite = { parsed: ParsedKey; locale: string; input: UpsertInput }

/** What one write did, in the terms a batch reports and a single `PUT` ignores. */
export type WriteOutcome = {
  view: DocumentView
  /** Whether this write is what brought the document into existence. */
  created: boolean
  /** Whether it appended a version, which is to say whether the body changed. */
  appended: boolean
}

/** The message on a document that is not there, or not there any more. */
export const NO_SUCH_DOCUMENT = 'No such document.'

const COULD_NOT_DELETE = 'Could not delete the document.'

/**
 * The half of a write a caller can fix without the database being asked
 * anything: the key grammar, the project's locales, and a body that matches
 * the type it claims.
 *
 * Exported because the batch endpoint runs it over every entry up front. It
 * raises a `FieldValidationException` on the bare field name — `key`, `locale`,
 * `type`, `content` — and the batch re-keys that under the entry's index.
 */
export function prepareWrite(ctx: ContentContext, input: UpsertInput): PreparedWrite {
  const parsed = parseRequestKey(input.key)
  const locale = resolveLocale(ctx.project, input.locale)
  assertContentMatchesType(parsed, input.type, input.content)
  assertSchemaDocument(parsed, locale, ctx.project, input)
  return { parsed, locale, input }
}

/**
 * How many times a write may lose a race before giving up.
 *
 * Two writers appending to the same document collide on the unique
 * `(documentId, number)` index — by design, because the alternative is two
 * version 4s and a forked history. The loser has to re-read and try again, and
 * three attempts is far past what a real collision needs while still being a
 * bound rather than a spin.
 *
 * Exported with `isLostRace` because every transactional write path needs the
 * same loop: the driver's `withTransaction` retries a `WriteConflict` on its
 * own, but a duplicate key carries no `TransientTransactionError` label and so
 * comes straight back out. A caller that reused only one half of the pair would
 * be exactly as broken as one that reused neither.
 */
export const MAX_ATTEMPTS = 3

/** What a caller is told when a save lost the race every time it tried. */
export const SAVE_RACE_LOST = 'Another writer changed this document; try again.'

@Injectable()
export class DocumentsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Creates or updates a document, appending a version when the body changed.
   *
   * The order of the checks is the contract: the key, the locale and the body
   * are settled before anything is read, because they are mistakes the caller
   * can fix in the form and should not cost a transaction. Everything from the
   * document lookup onwards runs inside one, so a version and the pointer to it
   * are never separately visible.
   */
  async upsert(ctx: ContentContext, input: UpsertInput): Promise<DocumentView> {
    const prepared = prepareWrite(ctx, input)

    for (let attempt = 1; ; attempt++) {
      try {
        const outcome = await this.writeOnce(ctx, prepared)
        await announceSettings(this.events, ctx, prepared.parsed.key, outcome.appended)
        return outcome.view
      } catch (err) {
        if (!isLostRace(err)) throw err
        // A lost race, not a bad request: re-read and append after whoever won.
        if (attempt < MAX_ATTEMPTS) continue
        // Out of attempts, and still nothing wrong with the request: the
        // caller is told to retry rather than handed a 500 about a database
        // that did exactly what its unique index is for.
        throw new WriteConflictException(SAVE_RACE_LOST)
      }
    }
  }

  /**
   * Marks a document deleted without removing anything.
   *
   * Soft, because a delete of the wrong key is a mistake somebody has to be
   * able to undo, and because the versions are the history of a page rather
   * than of a row — a later write to the same key revives the document and
   * carries on numbering, so the record of what was published when survives.
   */
  async remove(ctx: ContentContext, key: string, locale: string | undefined): Promise<void> {
    const parsed = parseRequestKey(key, COULD_NOT_DELETE)
    const wanted = resolveLocale(ctx.project, locale, COULD_NOT_DELETE)
    const deleted = await this.removeInSession(null, ctx, parsed, wanted)
    if (!deleted) throw new NotFoundException(NO_SUCH_DOCUMENT)

    // The same event a publish raises, and for the same reason: a document
    // that was live is not live any more, and a cache that only heard about
    // publishes would serve the deleted page for the rest of its TTL. Raised
    // for every delete rather than only for a published one — knowing whether
    // this key was ever cached would cost a read of the pointer we have just
    // stopped serving, and forgetting a key nothing cached is free.
    //
    // `emitAsync`, exactly as `PublishingService` does: the 204 is the
    // caller's evidence that the page is gone, and `emit` would let it beat
    // the invalidation to the wire.
    const event: PublishChangedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      key: parsed.key,
      locale: wanted,
    }
    await this.events.emitAsync(PUBLISH_CHANGED, event)
  }

  /**
   * The delete itself, in whatever session the caller is holding.
   *
   * Answers `false` for a key that names nothing rather than throwing, because
   * the two callers disagree about what that means: a `DELETE` of a missing
   * document is a 404, and a batch removing files that are already gone is a
   * `not-found` line in an otherwise successful push.
   *
   * `checked` is the folder policy the caller has *already* enforced for this
   * key — a batch checks its whole set up front so it can report every refusal
   * at once. Leave it out and the check happens here, which is what a single
   * `DELETE` wants.
   */
  async removeInSession(
    session: ClientSession | null,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    checked?: EffectiveFolderSettings,
  ): Promise<boolean> {
    const document = await this.documents
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        locale,
        deletedAt: null,
      })
      .session(session)
      .exec()
    if (!document) return false

    if (!checked) await assertMayWrite(this.folders, ctx, parsed)

    document.deletedAt = new Date()
    await document.save({ session: session ?? undefined })
    // A deleted schema is a schema that changed: whatever is holding a
    // validator compiled from it — or from something that `$ref`s it — is
    // holding a rule the environment no longer has. Raised here rather than in
    // each caller so a `DELETE` and a push's deletions cannot disagree.
    this.announceSchema(ctx, parsed.key)
    return true
  }

  /**
   * The version a document is publishing, for the view a write answers with.
   *
   * `latest` is passed in because it is usually the answer: publishing is what
   * moves this pointer, and a document whose published version is also its
   * newest one has been saved and published with nothing since. Only a document
   * with unpublished changes costs the extra read.
   */
  private async publishedVersion(
    document: DocumentDocument,
    latest: DocumentVersionDocument | null,
    session: ClientSession,
  ): Promise<Pick<DocumentVersion, 'number'> | null> {
    const published = document.publishedVersionId
    if (!published) return null
    if (latest && published.equals(latest._id)) return latest
    return this.versions.findById(published).select({ number: 1 }).session(session).exec()
  }

  /**
   * The write itself, in the caller's session: steps 4 to 7, in this order.
   *
   * Exported as a primitive so the batch endpoint applies exactly this
   * sequence rather than a second copy of it — the ordering here (type before
   * policy, policy before hash, version before pointer) is the contract, and
   * two implementations of it would drift apart on the first change to either.
   *
   * `checked` is the folder policy the caller has already enforced, along with
   * the settings it read doing so. A batch passes it, having checked its whole
   * set up front; a single `PUT` leaves it out and the check happens here, at
   * the point in the order it has always happened.
   */
  async writeInSession(
    session: ClientSession,
    ctx: ContentContext,
    { parsed, locale, input }: PreparedWrite,
    checked?: EffectiveFolderSettings,
    cache?: SchemaBatchCache,
  ): Promise<WriteOutcome> {
    const projectId = ctx.project._id
    const envId = ctx.environment._id
    const filter = { projectId, envId, key: parsed.key, locale }
    let document = await this.documents.findOne(filter).session(session).exec()

    // Before the folder read and before the hash: changing a document's
    // type is not something we do, so there is nothing else to check.
    if (document && document.type !== input.type) {
      throw new FieldValidationException(
        {
          type: `This document is ${document.type}. Delete it and create a new one to change its type.`,
        },
        COULD_NOT_SAVE,
      )
    }

    // Before anything is written and after the key has been settled: two
    // schemas whose names differ only by a hyphen would generate one type name,
    // and the second of them is a rename rather than a save.
    const definesSchema = schemaNameOf(parsed.key)
    if (definesSchema !== null) await this.assertTypeNameFree(session, ctx, definesSchema, cache)

    await this.assertSchemaBindable(session, ctx, parsed, input, cache)

    const effective = checked ?? (await assertMayWrite(this.folders, ctx, parsed))

    // After the policy and before the hash, so a body nobody may write is
    // refused for that reason rather than for its contents, and a body that is
    // refused costs no version.
    await this.assertBodyValid(session, ctx, input, {
      definesSchema,
      // What the row will hold once this write lands: `schema` absent leaves
      // whatever is there, which is what `applyMetadata` does further down.
      schemaName: input.schema !== undefined ? input.schema : (document?.schemaName ?? null),
      folderDefaultSchema: effective.defaultSchema,
      cache,
    })

    const hash = contentHash(input.content)
    // The latest version *is* the current one: versions are only appended,
    // and every append below moves `currentVersionId` with it.
    const latest = document
      ? await this.versions
          .findOne({ documentId: document._id })
          .sort({ number: -1 })
          .session(session)
          .exec()
      : null

    const created = !document
    document ??= (
      await this.documents.create(
        [{ ...filter, type: input.type, createdBy: actorRef(ctx.actor) }],
        {
          session,
        },
      )
    )[0]

    let current = latest
    const appended = !latest || latest.contentHash !== hash
    if (appended) {
      const [version] = await this.versions.create(
        [
          {
            documentId: document._id,
            projectId,
            envId,
            number: (latest?.number ?? 0) + 1,
            content: input.content,
            contentHash: hash,
            message: input.message ?? null,
            createdBy: actorRef(ctx.actor),
          },
        ],
        { session },
      )
      document.currentVersionId = version._id
      current = version
    }

    applyMetadata(document, input)
    // A write to a deleted key revives it: the caller asked for this
    // content to exist at this key, which is exactly what undelete means.
    document.deletedAt = null
    await document.save({ session })

    if (definesSchema !== null) {
      // Everything this batch had worked out about the environment's schemas
      // was worked out before this write: the name set is a name short, and a
      // validator compiled from the old body is the old rule.
      forgetSchemaBatchCache(cache)
      this.announceSchema(ctx, parsed.key)
    }

    return {
      view: withContent(
        toDocumentView(document, {
          current,
          // A save never publishes, so what is live is whatever was live
          // before it — but the response still has to say so, because it is
          // what tells the editor their change is a draft.
          published: await this.publishedVersion(document, latest, session),
          folderSearchable: effective.searchable,
          folderDefaultSchema: effective.defaultSchema,
        }),
        current?.content,
      ),
      created,
      appended,
    }
  }

  /**
   * Refuses a `schema` the document could not honour.
   *
   * Inside the transaction because the last of the three questions is about the
   * environment as it stands *in this push*: a schema written moments earlier
   * in the same batch is one this document may name, and a read outside the
   * session would not see it. A folder's `defaultSchema` gets no such check —
   * the `_index` and the schema it names arrive together often enough that
   * refusing it would break the ordinary push; a name that turns out to be
   * missing surfaces when the body is validated instead.
   */
  private async assertSchemaBindable(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    input: UpsertInput,
    cache?: SchemaBatchCache,
  ): Promise<void> {
    const name = input.schema
    if (name === undefined || name === null) return

    if (isSchemaKey(parsed.key)) {
      throw new FieldValidationException({ schema: SCHEMA_HAS_NO_SCHEMA }, COULD_NOT_SAVE)
    }
    // Before the existence check, so a Markdown page naming a schema is told
    // the thing it can actually act on rather than which names are free.
    if (input.type !== 'json') {
      throw new FieldValidationException({ schema: SCHEMA_NEEDS_JSON }, COULD_NOT_SAVE)
    }
    if (!(await this.schemas.namesIn(ctx, session, cache)).has(name)) {
      throw new FieldValidationException({ schema: noSuchSchema(name) }, COULD_NOT_SAVE)
    }
  }

  /**
   * The body itself, checked against the schema in force for it.
   *
   * Two different checks wear one name here, because a document is one of two
   * things. A schema document is checked by *compiling* it: §7 says an
   * untrusted schema that ajv will not build is a 422 on the schema and never a
   * 500 on whoever referenced it, and this is the last moment the person who
   * can fix it is holding it. Everything else is checked against the schema it
   * is bound to, in `current` mode — a draft is measured against the draft of
   * its schema, so the two can move together in one push (§3.1).
   *
   * Inside the transaction, and reading in the session, for the reason
   * `assertSchemaBindable` gives: a schema written moments earlier in the same
   * push is the one this body has to satisfy.
   */
  private async assertBodyValid(
    session: ClientSession,
    ctx: ContentContext,
    input: UpsertInput,
    binding: {
      definesSchema: string | null
      schemaName: string | null
      folderDefaultSchema: string | null
      cache?: SchemaBatchCache
    },
  ): Promise<void> {
    if (input.type !== 'json') return

    if (binding.definesSchema !== null) {
      const compiled = await this.schemas.compileDraft(
        ctx,
        binding.definesSchema,
        input.content,
        session,
      )
      if (!compiled.ok) {
        throw new FieldValidationException(
          { content: schemaWillNotCompile(compiled.reason) },
          COULD_NOT_SAVE,
        )
      }
      return
    }

    const { effectiveSchema } = effectiveSchemaOf(
      { type: input.type, schemaName: binding.schemaName },
      binding.folderDefaultSchema,
    )
    if (effectiveSchema === null) return

    const check = await this.schemas.check(ctx, effectiveSchema, 'current', input.content, {
      session,
      cache: binding.cache,
    })
    switch (check.outcome) {
      case 'ok':
        return
      // Only a folder default can be missing here: a document's own `schema` is
      // refused by `assertSchemaBindable` before this runs.
      case 'missing':
        throw new FieldValidationException(
          { schema: noSuchSchema(effectiveSchema) },
          COULD_NOT_SAVE,
        )
      case 'broken':
        throw new FieldValidationException(
          { schema: brokenSchema(effectiveSchema) },
          COULD_NOT_SAVE,
        )
      case 'invalid':
        throw new FieldValidationException(check.fields, COULD_NOT_SAVE)
    }
  }

  /**
   * Tells the process that a schema document changed, if this key is one.
   *
   * Fire-and-forget, and inside the transaction on purpose: the only listener
   * drops compiled validators held for this environment, so an aborted write
   * costs at most one recompile of a schema nobody asked for — where the
   * opposite mistake is a validator that outlives the rule it was built from.
   */
  private announceSchema(ctx: ContentContext, key: string): void {
    const name = schemaNameOf(key)
    if (name === null) return
    const event: SchemaChangedEvent = {
      projectId: String(ctx.project._id),
      envId: String(ctx.environment._id),
      name,
    }
    this.events.emit(SCHEMA_CHANGED, event)
  }

  /**
   * Refuses a schema name that would generate a type name another schema in
   * this environment already generates.
   *
   * The generated types are one file per environment, so the clash is real
   * rather than stylistic: `faq-item` and `faqitem` both become `FaqItem` in
   * everything but capitalisation, and the second one to be written would
   * silently shadow the first for every consumer.
   */
  private async assertTypeNameFree(
    session: ClientSession,
    ctx: ContentContext,
    name: string,
    cache?: SchemaBatchCache,
  ): Promise<void> {
    const taken = typeNameKeyOf(name)
    for (const existing of await this.schemas.namesIn(ctx, session, cache)) {
      if (existing === name || typeNameKeyOf(existing) !== taken) continue
      throw new FieldValidationException(
        {
          key: `"${name}" and "${existing}" would generate the same type name ${typeNameOf(existing)}.`,
        },
        COULD_NOT_SAVE,
      )
    }
  }

  /**
   * The current version of a live document, as a client would have recorded it:
   * the number and hash a `sync/diff` reports as `remoteVersion`/`remoteHash`.
   *
   * `null` for no such document, a deleted one, or one with no version yet —
   * the three ways of holding nothing a caller could have based a write on.
   *
   * Takes the session rather than opening one, because its only caller checks
   * bases inside the transaction that is about to write: read outside it, the
   * head could move between the check and the write it is checking.
   */
  async headOf(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    locale: string,
  ): Promise<{ version: number; hash: string } | null> {
    const document = await this.documents
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key,
        locale,
        deletedAt: null,
      })
      .select({ currentVersionId: 1 })
      .session(session)
      .exec()
    if (!document?.currentVersionId) return null

    const version = await this.versions
      .findById(document.currentVersionId)
      .select({ number: 1, contentHash: 1 })
      .session(session)
      .exec()
    return version ? { version: version.number, hash: version.contentHash } : null
  }

  /** One attempt at the transactional part of a single write. */
  private async writeOnce(ctx: ContentContext, prepared: PreparedWrite): Promise<WriteOutcome> {
    const session = await this.connection.startSession()

    try {
      let outcome: WriteOutcome | undefined
      // `withTransaction` rather than a manual start/commit/abort: it also
      // retries the whole callback on the transient errors a replica set can
      // raise mid-election, which a hand-rolled version silently would not.
      await session.withTransaction(async () => {
        outcome = await this.writeInSession(session, ctx, prepared)
      })

      // Unreachable: `withTransaction` propagates whatever the callback threw.
      // Present so the return type is honest without a non-null assertion.
      if (!outcome) throw new Error('The document transaction committed nothing.')
      return outcome
    } finally {
      await session.endSession()
    }
  }
}

/**
 * The body has to match the type it claims, and a folder index has to be json.
 *
 * `_index` is a document like any other in storage, but it is the only one this
 * API reads itself: `FoldersService` parses it as an object of settings, so a
 * Markdown one would be a folder that silently configures nothing.
 */
function assertContentMatchesType(parsed: ParsedKey, type: string, content: unknown): void {
  if (parsed.isIndex && type !== 'json') {
    throw new FieldValidationException(
      { type: 'A folder index must be a json document: it holds the folder settings.' },
      COULD_NOT_SAVE,
    )
  }
  if (content === undefined) {
    throw new FieldValidationException({ content: 'Enter the document body.' }, COULD_NOT_SAVE)
  }
  const isObject = typeof content === 'object' && content !== null && !Array.isArray(content)
  if (type === 'json' && !isObject) {
    throw new FieldValidationException(
      { content: 'A json document needs an object body.' },
      COULD_NOT_SAVE,
    )
  }
  if (type !== 'json' && typeof content !== 'string') {
    throw new FieldValidationException(
      { content: `A ${type} document needs a string body.` },
      COULD_NOT_SAVE,
    )
  }
}

/**
 * Copies the metadata a request actually named onto the row.
 *
 * Absent is "leave it", not "clear it": a CLI pushing bodies and a dashboard
 * editing a title are both partial statements about a document, and a `PUT`
 * that reset `order` and `tags` because it did not mention them would lose an
 * editor's arrangement every time the content was synced.
 */
function applyMetadata(document: DocumentDocument, input: UpsertInput): void {
  if (input.title !== undefined) document.title = input.title
  if (input.order !== undefined) document.order = input.order
  if (input.tags !== undefined) document.tags = input.tags
  if (input.searchable !== undefined) document.searchable = input.searchable
  // `schemaName` on the row, `schema` on the wire — see `Document.schemaName`.
  if (input.schema !== undefined) document.schemaName = input.schema
}

/**
 * Tells the rest of the process that a folder's settings moved, if this write
 * was one.
 *
 * After the transaction and awaited, exactly as a publish announces itself: the
 * 200 is the caller's evidence that the change is in force, and `emit` would
 * let it beat the cache invalidation to the wire. Only when the body actually
 * changed — a `PUT` that re-sent the same `_index` changed nothing for anyone
 * to forget.
 *
 * Shared by the single write and the batch, so the two cannot disagree about
 * which keys are folder settings.
 */
export async function announceSettings(
  events: EventEmitter2,
  ctx: ContentContext,
  key: string,
  appended: boolean,
): Promise<void> {
  if (!appended) return
  const path = indexFolderOf(key)
  if (path === null) return
  const event: FolderSettingsChangedEvent = {
    projectId: ctx.project._id.toString(),
    envId: ctx.environment._id.toString(),
    path,
  }
  await events.emitAsync(FOLDER_SETTINGS_CHANGED, event)
}

/** Mongo's "another transaction touched this first" code. */
const WRITE_CONFLICT = 112

/**
 * Whether a failed write is one that retrying can fix.
 *
 * Two writers arriving at the same key at the same moment collide on one of
 * two unique indexes: the document identity if neither existed yet, or the
 * version number if both did. Both mean "somebody else got there first", and
 * both are correct answers from the database rather than bugs — the retry
 * re-reads and appends after the winner.
 *
 * `WriteConflict` is in here too even though `withTransaction` retries it
 * itself, because it can also reach a caller that has run out of the driver's
 * own patience — and the answer to it is the same answer.
 */
export function isLostRace(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'code' in err && err.code === WRITE_CONFLICT) {
    return true
  }
  return (
    isDuplicateKeyOn(err, 'number') ||
    isDuplicateKeyOn(err, 'key') ||
    isDuplicateKeyOn(err, 'locale')
  )
}
