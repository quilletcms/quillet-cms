import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import {
  FieldValidationException,
  FORM_FIELD,
  type FieldErrors,
} from '../common/errors/field-error'
import {
  BINDS_TRANSLATIONS,
  COMPONENT_IN_USE,
  FOLDER_BINDS_DOCUMENTS,
  InUseException,
  MAX_USED_BY,
  type InUseReferrer,
} from '../common/errors/in-use'
import { WriteConflictException } from '../common/errors/write-conflict'
import { ifMatchHash } from '../common/http/if-match'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import {
  brokenSchema,
  isSchemaKey,
  SCHEMA_HAS_NO_SCHEMA,
  SCHEMA_NEEDS_JSON,
  schemaNameOf,
  SCHEMAS_PREFIX,
  schemaWillNotCompile,
  typeNameKeyOf,
  typeNameOf,
  unbindsDocument,
} from '../schemas/schema-key'
import {
  assetIdsOf,
  assetPropertyAt,
  assetRefusal,
  assetUseProblem,
  collectAssetReferences,
  noAsset,
  NOT_AN_ASSET_ID,
  SCHEMA_HOLDS_NO_ASSET,
  type AssetProperty,
  type AssetReference,
} from '../assets/asset-references'
import { isAssetId } from '../assets/asset-id'
import { AssetUrls } from '../assets/asset-urls'
import { AssetsService } from '../assets/assets.service'
import {
  collectMarkdownAssetReferences,
  MARKDOWN_TYPES,
  PRIVATE_IN_MARKDOWN,
} from '../assets/markdown-asset-references'
import { embedGraphOf, strayComponentsAt } from '../schemas/composition'
import { linkRefsOf, validateLinks } from '../schemas/links'
import { previewOf } from '../schemas/preview'
import {
  collectReferences,
  noDocumentAt,
  notJson,
  notOfSchema,
  referenceNameAt,
  referenceField,
  refKeysOf,
  refusedReference,
  type ContentReference,
} from '../schemas/references'
import { sanitiseAt } from '../schemas/sanitise'
import {
  changeFolderDefaults,
  deleteOtherInstances,
  folderCannotDefaultTo,
  isSingletonSchema,
  needsSingletonComponent,
  NO_SINGLETONS,
  SINGLETON_BOUND,
  singletonKeyOf,
  singletonLivesAt,
  singletonNameOf,
} from '../schemas/singletons'
import { SCHEMA_CHANGED, type SchemaChangedEvent } from '../schemas/schemas.events'
import {
  forgetSchemaBatchCache,
  newSchemaBatchCache,
  SchemasService,
  type SchemaBatchCache,
} from '../schemas/schemas.service'
import type { ContentItem } from '../webhooks/events'
import { WebhooksOutbox } from '../webhooks/outbox'
import {
  defaultLocaleBodies,
  hasLiveBase,
  mergedBody,
  type LocaleBases,
  type ResolvedBody,
} from './bases'
import { boundByFolder, countBoundTo, referencesAnyOf, type BoundDeps } from './bound'
import { contentHash } from './content-hash'
import { documentFilter, scopeOf, type ContentContext } from './context'
import { parseFolderSettings } from './folder-settings'
import { FOLDER_SETTINGS_CHANGED, type FolderSettingsChangedEvent } from './folders.events'
import {
  folderDefaultsApplyTo,
  FoldersService,
  type EffectiveFolderSettings,
} from './folders.service'
import {
  assertNotTooDeep,
  assertNameNotReserved,
  assertSchemaDocument,
  assertLakeDocument,
  assertSingletonKey,
  COULD_NOT_SAVE,
  NO_SUCH_DOCUMENT,
  NoSuchSchemaException,
  parseRequestKey,
  resolveLocale,
  TypeConflictException,
} from './inputs'
import { identityOf, indexFolderOf, type ParsedKey } from './key.util'
import {
  attributeFallbacks,
  sharedField,
  sharedIn,
  type SharedPaths,
  type WholePaths,
} from './merge'
import { PUBLISH_CHANGED, type PublishChangedEvent } from './publishing.events'
import { SEARCHABLE_CHANGED, type SearchableChangedEvent } from './searchable.events'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { assertMayWrite } from './sync-source'
import {
  effectiveSchemaOf,
  NO_KEY_BINDING,
  toDocumentView,
  withContent,
  type DocumentView,
  type KeyBinding,
} from './views'

/**
 * What a save may assume about the key it writes to (design §6.3).
 *
 * `upsert` is what a `PUT` has always done and still does — no route takes
 * this — and is what an absent `mode` means. `create` and `update` are for a
 * caller that cannot see the editor's state and has to say which of the two
 * it meant: an assistant told to write a new page must not quietly overwrite
 * one somebody already has at that key, and one told to edit a page must not
 * quietly create it under a mistyped key.
 */
export const WRITE_MODES = ['create', 'update', 'upsert'] as const

export type WriteMode = (typeof WRITE_MODES)[number]

/** What a `create` is told when the key already holds a live document. */
export const DOCUMENT_EXISTS = 'A document with this key already exists.'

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
  /**
   * The `If-Match` header's raw value, when the request sent one.
   *
   * Raw rather than parsed, so the one place that decides what a header means
   * is the one place that compares it: a caller that parsed it first would have
   * to decide, on its own, what an unreadable header means.
   */
  ifMatch?: string
  /** Whether the key must be free, must be taken, or either. Absent is `upsert`. */
  mode?: WriteMode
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

/**
 * Where a promoted or cloned version came from, as the writer is told it.
 *
 * Passed in rather than derived, because only the caller knows: a save has no
 * origin, and the promotion that does is the one holding the record's id
 * before the record exists (§3.2).
 */
export type WriteOrigin = {
  kind: 'promote' | 'clone'
  fromEnvKey: string
  fromVersion: number
  promotionId: Types.ObjectId
}

/**
 * One source head, with the body a promotion is about to copy.
 *
 * Everything `writeInSession` is about to be handed, so the promotion reads the
 * source once and writes from what it read rather than reaching back into it
 * mid-transaction.
 */
export type SourceHead = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  searchable: boolean | null
  schemaName: string | null
  version: number
  hash: string
  content: unknown
}

/** The projection `sourceHeadsOf` reads, as Mongo hands it back. */
type SourceRow = {
  key: string
  locale: string
  type: string
  title?: string | null
  order?: number
  tags?: string[]
  searchable?: boolean | null
  schemaName?: string | null
  currentVersionId?: Types.ObjectId | null
}

/** What one write did, in the terms a batch reports and a single `PUT` ignores. */
export type WriteOutcome = {
  view: DocumentView
  /** Whether this write is what brought the document into existence. */
  created: boolean
  /** Whether it appended a version, which is to say whether the body changed. */
  appended: boolean
  /**
   * Whether it brought a deleted document back. Separate from `appended`
   * because the two come apart exactly where it matters: re-pushing an
   * identical body to a key somebody deleted appends no version and still
   * changes what the environment serves.
   */
  revived: boolean
  /**
   * Whether this write moved the row's own `searchable`.
   *
   * On the outcome rather than worked out afterwards, because it is knowable
   * only inside the write: the value before is overwritten by `applyMetadata`
   * and the row is never read again. The search index is the only subscriber,
   * and `applyMetadata` setting the same value again must not raise anything.
   */
  searchableMoved: boolean
  /**
   * Whether this write moved any of the row's own metadata — title, order,
   * tags, `searchable` or `schema`.
   *
   * Captured immediately after `applyMetadata` and **before** the derived
   * fields are assigned (R8): `refs`, `assets`, `preview` and `boundSchema` are
   * written on every save, and assigning an array marks its path modified
   * whatever it holds — so `isModified()` at save time is `true` for every
   * write and would say "metadata moved" on an identical re-promotion.
   *
   * A promotion is the only caller that reports it: `sync/bulk` keeps saying
   * `unchanged` for a metadata-only push, because a lock file records bodies
   * and `updated` there would make a push look like it rewrote a file it did
   * not.
   */
  metadataChanged: boolean
  /**
   * What a `content.published` row would say about this revive, or `null` when
   * the write revived nothing — or revived a document that was serving nothing,
   * which puts no key back into delivery.
   *
   * Returned rather than enqueued here, because whose row it is depends on the
   * caller: a single `PUT` is one delivery with one item, and a push reviving
   * two hundred keys is one delivery with two hundred (§4.2). Enqueuing per
   * document would be the fan-out that rule exists to prevent.
   */
  revivedItem: ContentItem | null
}

/** What a delete did, in the terms the caller's outbox row needs. */
export type RemoveOutcome = { deleted: boolean; wasPublished: boolean; at: Date }

const NOT_DELETED: RemoveOutcome = { deleted: false, wasPublished: false, at: new Date(0) }

const COULD_NOT_DELETE = 'Could not delete the document.'

/**
 * The half of a write a caller can fix without the database being asked
 * anything: the `If-Match` header's grammar, the key grammar, the project's
 * locales, and a body that matches the type it claims.
 *
 * Exported because the batch endpoint runs it over every entry up front. It
 * raises a `FieldValidationException` on the bare field name — `key`, `locale`,
 * `type`, `content`, or `_form` for the header — and the batch re-keys that
 * under the entry's index.
 */
export function prepareWrite(ctx: ContentContext, input: UpsertInput): PreparedWrite {
  // First, because it is about whether the request may be applied at all: a
  // body that would have been refused anyway is beside the point when the
  // condition the caller attached to the save could never be evaluated.
  assertIfMatchReadable(input.ifMatch)
  const parsed = parseRequestKey(input.key)
  const locale = resolveLocale(ctx.project, input.locale)
  assertContentMatchesType(parsed, input.type, input.content)
  // Before `assertSchemaDocument`, which is the first thing to walk the body:
  // every later pass over it recurses, and the answer to a body nested past
  // what a stack can hold is a 422 rather than whichever walk met it first.
  assertNotTooDeep(input.content)
  assertSchemaDocument(parsed, locale, ctx.project, input)
  // The pure half of the `_singletons/` rule (§8.6). The other half — whether
  // the component it names exists and is a singleton, and whether this key
  // already holds one — reads the environment, so it is
  // `assertUnderSingletons` inside the transaction.
  assertSingletonKey(parsed, input)
  // The whole of the `_lakes/` rule (design §5.2): unlike a singleton's, none
  // of it reads the environment, so none of it waits for the transaction.
  assertLakeDocument(parsed, locale, ctx.project, input)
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

/**
 * How many translations one delete may rebind.
 *
 * A key holds at most one row per project locale, so this is already far past
 * any project — it exists so the rule is *stated* rather than assumed: the
 * delete of a binding source either rebinds every remaining row or refuses,
 * and "every remaining row" needs a number to be a promise rather than a hope.
 */
export const MAX_REBOUND = 100

/** What a caller is told when a save lost the race every time it tried. */
export const SAVE_RACE_LOST = 'Another writer changed this document; try again.'

/**
 * What a save whose `If-Match` no longer names the head is told.
 *
 * 409 `conflict`, the same envelope a lost race gets, because it is the same
 * situation seen a moment earlier: somebody else wrote, and this caller is
 * holding a version that is no longer current. The difference is only that the
 * caller asked to be told rather than finding out by overwriting.
 */
export const HEAD_MOVED =
  'This document has changed since you opened it. Reload it and apply your change again.'

/** What a save whose `If-Match` this API could not have issued is told. */
export const BAD_IF_MATCH =
  'Send If-Match as W/"<contentHash>", quoting a contentHash this API gave you. ' +
  'Leave the header off to save over whatever is there.'

/**
 * Refuses an `If-Match` this API could not have issued, before anything is read.
 *
 * 422 rather than the 409 a mismatch gets, and for the opposite reason: a
 * validator from somewhere else — `*` and a list included — is a request to
 * fix, not a race to retry, and answering "reload and try again" would send a
 * client round a loop that can never end. 422 rather than 400 because that is
 * what every other input this API understood and refused answers with, and
 * `_form` because a header has no form input to sit under — which is exactly
 * what `_form` is for.
 */
function assertIfMatchReadable(header: string | undefined): void {
  if (header === undefined || ifMatchHash(header) !== null) return
  throw new FieldValidationException({ [FORM_FIELD]: BAD_IF_MATCH }, COULD_NOT_SAVE)
}

/**
 * Refuses a write whose `mode` the key's current state contradicts.
 *
 * A deleted row counts as absent both ways, as it does to every reader: a
 * `create` revives it — which is what a write to a deleted key has always
 * done — and an `update` is told what a `GET` of it would be told.
 */
function assertModeAllows(mode: WriteMode, document: DocumentDocument | null): void {
  const present = document !== null && document.deletedAt === null
  if (mode === 'create' && present) {
    throw new ConflictException({ error: 'conflict', message: DOCUMENT_EXISTS })
  }
  if (mode === 'update' && !present) throw new NotFoundException(NO_SUCH_DOCUMENT)
}

export type { LocaleBases } from './bases'

/**
 * The schema in force for one write, settled once and asked twice.
 *
 * The body is checked against it and then the references in that body are, so
 * resolving the binding a second time would be a way for the two halves of one
 * answer to disagree about which schema they were talking about.
 */
type WriteBinding = {
  /** The schema this write *defines*, when the document is a schema document. */
  definesSchema: string | null
  /** The schema its body is measured against, folder default included. */
  effectiveSchema: string | null
  cache?: SchemaBatchCache
}

@Injectable()
export class DocumentsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
    // For the target checks only: `AssetsModule` never imports this one, so the
    // dependency runs one way and the asset half of a save reads asset rows
    // through the service that owns them rather than a model of its own.
    private readonly assets: AssetsService,
    // For the Markdown walk alone: the pattern that recognises an asset URL is
    // derived from the one that writes them (§6).
    private readonly assetUrls: AssetUrls,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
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
        // Both after the commit, and both only when something actually moved: a
        // save that changed nothing is a schema nobody has to recompile and a
        // folder policy nobody has to re-read. A revive counts as movement —
        // the `_index` that was not there a moment ago is in force again.
        const changed = outcome.appended || outcome.revived
        if (changed) await announceSchema(this.events, ctx, prepared.parsed.key)
        await announceSettings(this.events, ctx, prepared.parsed.key, changed)
        await announceSearchable(
          this.events,
          ctx,
          prepared.parsed.key,
          prepared.locale,
          outcome.searchableMoved,
        )
        // A revive announces itself like a publish, and has to: the delete
        // left `publishedVersionId` alone, so the key is live again the
        // instant this commits. Only a revive — an ordinary draft write
        // changes nothing a reader can see, and raising this for one would
        // retire every listing of the environment on every save.
        if (outcome.revived) {
          // `writeInSession` wrote the `content.published` row in the same
          // transaction; this is only the nudge.
          this.outbox.wake()
          await this.announceLiveChange(ctx, prepared.parsed.key, prepared.locale)
        }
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
    // Before the existence probe, which is the order every write uses —
    // `writeInSession` checks the same policy before it reads the document.
    // Asking the other way round made the 404 an existence oracle: a CLI key
    // barred from a `dashboard`-only folder could still learn, key by key,
    // which documents that folder holds.
    const checked = await assertMayWrite(this.folders, ctx, parsed)
    const outcome = await this.removeOnce(ctx, parsed, wanted, checked)
    if (!outcome.deleted) throw new NotFoundException(NO_SUCH_DOCUMENT)

    this.outbox.wake()

    // The same event a publish raises, and for the same reason: a document
    // that was live is not live any more, and a cache that only heard about
    // publishes would serve the deleted page for the rest of its TTL. Raised
    // for every delete rather than only for a published one — knowing whether
    // this key was ever cached would cost a read of the pointer we have just
    // stopped serving, and forgetting a key nothing cached is free.
    await this.announceLiveChange(ctx, parsed.key, wanted)
    await announceSchema(this.events, ctx, parsed.key)
  }

  /**
   * Tells the rest of the process that what this environment serves for a key
   * has changed without anybody publishing anything.
   *
   * Two callers, one event: a delete takes a live document out of delivery and
   * a revive puts it back, and `PUBLISH_CHANGED` is what the cache listens to
   * for both. `emitAsync`, exactly as `PublishingService` does — the 200 or the
   * 204 is the caller's evidence that the change is in force, and `emit` would
   * let it beat the invalidation to the wire.
   */
  private async announceLiveChange(
    ctx: ContentContext,
    key: string,
    locale: string,
  ): Promise<void> {
    const event: PublishChangedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      key,
      locale,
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
   * `_checked` is the folder policy the caller has already enforced, along with
   * the settings it read doing so — required, because both callers enforce it
   * before they get here: a batch checks its whole set up front, and a single
   * `DELETE` checks before it probes. Unused in the body, and named with the
   * underscore to say so: it is the caller's assertion, and the settings it
   * carries are what a future caller reporting an inherited field will need.
   *
   * `guardReferences` is the other half a batch does for itself:
   * `assertDeletableAll` guards every deletion together so a push is refused
   * once, with every referrer named, rather than at whichever deletion happened
   * to be reached first.
   *
   * Answers `wasPublished` — read from the row before anything moves, because
   * the delete leaves the pointer alone — so the caller's `content.deleted`
   * row can say whether delivery was serving the key.
   */
  async removeInSession(
    session: ClientSession | null,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    _checked: EffectiveFolderSettings,
    guardReferences = false,
  ): Promise<RemoveOutcome> {
    const document = await this.documents
      .findOne(documentFilter(ctx, parsed.key, locale))
      .session(session)
      .exec()
    if (!document) return NOT_DELETED

    const wasPublished = document.publishedVersionId !== null

    // After the existence probe on purpose: a key that holds nothing cannot be
    // deleted, and 409 "still in use" about a document that is not there would
    // be a worse answer than 404.
    if (guardReferences) {
      await this.assertKeysFree(session, ctx, [parsed.key])
      await this.assertComponentsFree(session, ctx, [parsed.key])
      await this.assertFolderBindingsFree(session, ctx, [{ key: parsed.key, locale }])
    }

    // Before the row is marked deleted, and in the caller's session where
    // there is one: a translation must never be left resolving its component
    // through a row that is no longer there.
    await this.rebindTranslations(session, ctx, parsed.key, locale, document)

    const at = new Date()
    document.deletedAt = at
    await document.save({ session: session ?? undefined })
    // A deleted schema is a schema that changed — whatever is holding a
    // validator compiled from it, or from something that `$ref`s it, is holding
    // a rule the environment no longer has — but the announcement belongs to
    // whoever owns the transaction, so both callers raise it after they commit.
    return { deleted: true, wasPublished, at }
  }

  /**
   * Writes a key's binding onto its translations before the row that carries
   * it goes away.
   *
   * A schema binds a *key* (§11), and the place that fact is stored is the
   * default locale's row: a translation that names nothing of its own resolves
   * through it. What keeps that true across this delete is that the binding is
   * read from the row whether or not it is soft-deleted
   * (`defaultLocaleBindings`) — this stamp does not carry it, and nothing
   * depends on it having run.
   *
   * It runs because an explicit binding on each row is cheaper to reason about
   * than one inherited from a row that is no longer listed: every one of them
   * ends up naming exactly what it resolved to a moment before. Before the
   * delete rather than after it, and in the caller's session, which both
   * callers now hold: the stamp and the delete are one decision, and a stamp
   * that committed without its delete would rebind rows nothing asked to
   * rebind.
   *
   * Past `MAX_REBOUND` rows it refuses instead. Fail closed: leaving some rows
   * stamped and others unbound is the one outcome worse than either.
   */
  private async rebindTranslations(
    session: ClientSession | null,
    ctx: ContentContext,
    key: string,
    locale: string,
    document: Pick<DocumentDocument, 'type'> & { schemaName?: string | null },
  ): Promise<void> {
    // Only the default locale's row is a binding source, and only a row that
    // names a schema is one at all: a key already falling through to its
    // folder's default goes on doing so, because the folder is still there.
    if (document.type !== 'json' || locale !== ctx.project.defaultLocale) return
    const name = document.schemaName ?? null
    if (name === null) return

    const filter = {
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      key,
      locale: { $ne: locale },
      deletedAt: null,
      type: 'json',
      // Only the rows that were resolving through this one. A translation that
      // names its own schema is already bound by itself.
      schemaName: null,
    }
    const rows = await this.documents
      .find(filter)
      .select({ locale: 1 })
      .sort({ locale: 1 })
      .limit(MAX_REBOUND + 1)
      .session(session)
      .lean<{ locale: string }[]>()
      .exec()
    if (rows.length === 0) return
    if (rows.length > MAX_REBOUND) {
      throw new InUseException(
        rows.slice(0, MAX_USED_BY).map((row) => ({ key, locale: row.locale })),
        BINDS_TRANSLATIONS,
      )
    }
    await this.documents
      .updateMany(filter, { $set: { schemaName: name } }, { session: session ?? undefined })
      .exec()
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
   * sequence rather than a second copy of it — the ordering here (policy before
   * anything the document's own state can be read from, then type, then hash,
   * then version before pointer) is the contract, and two implementations of it
   * would drift apart on the first change to either.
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
    bases?: LocaleBases,
    origin?: WriteOrigin,
  ): Promise<WriteOutcome> {
    const projectId = ctx.project._id
    const envId = ctx.environment._id
    const filter = { projectId, envId, key: parsed.key, locale }

    // One for this write when the caller has none. A batch threads its own,
    // covering the whole push; a single `PUT` had nothing, so each of the four
    // questions this method asks of the schema — the rich text paths, the
    // groups, the link paths and the reference properties — walked it from
    // scratch and re-read every embedded schema from Mongo *per path it is
    // reachable down*, inside the transaction. One descent per `(mode, name)`
    // is the whole point of the walk being one walk. Created here rather than
    // higher up so it lives exactly as long as this write and cannot go stale:
    // `withTransaction` may run this callback again, and a fresh cache each
    // attempt is the same reason `forgetSchemaBatchCache` exists.
    const batch = cache ?? newSchemaBatchCache()

    // First, and before the document is read at all: `assertMayWrite` reads
    // only the folder's settings, so its 403 is the same answer whether or not
    // the key holds anything — and every refusal below this line is not. A
    // barred CLI that was told 422 "this document is json" for one key and 403
    // for another could enumerate a folder it may not write, two probes at a
    // time, which is exactly the oracle `DELETE` was fixed to close.
    const effective = checked ?? (await assertMayWrite(this.folders, ctx, parsed))

    let document = await this.documents.findOne(filter).session(session).exec()

    // The caller's assumption about the key, against the row this write is
    // about to append to — and first, because a create aimed at a key that is
    // taken is refused for that, not for whichever of the body's checks below
    // it would also have failed.
    //
    // Race-safe for the reason the write itself is: two creates of a new key
    // both read nothing here, both insert, and the unique
    // `(projectId, envId, key, locale)` index refuses the second — a lost race,
    // which `upsert` retries, and the retry reads the winner's row and is
    // refused here. Two creates reviving one deleted row both write that row,
    // which is a `WriteConflict`, retried the same way.
    assertModeAllows(input.mode ?? 'upsert', document)

    // Before the hash: changing a document's type is not something we do, so
    // there is nothing else to check.
    if (document && document.type !== input.type) {
      throw new TypeConflictException(document.type, COULD_NOT_SAVE)
    }

    // Before anything is written and after the key has been settled: two
    // schemas whose names differ only by a hyphen would generate one type name,
    // and the second of them is a rename rather than a save.
    const definesSchema = schemaNameOf(parsed.key)
    if (definesSchema !== null) {
      // On creation only: a component that took the name before it was
      // reserved stays editable, so the answer depends on the row just read.
      assertNameNotReserved(definesSchema, document !== null && document.deletedAt === null)
      await this.assertTypeNameFree(session, ctx, definesSchema, batch)
    }

    await this.assertSchemaBindable(session, ctx, parsed, input, batch)

    // Which components have exactly one instance, read once for this write and
    // only where it can change the answer: the implicit binding of a
    // `_singletons/` key and the two refusals below are the only readers, and a
    // schema document, an md page and a text page are none of them. Memoised on
    // the batch cache, so a push pays for it once.
    //
    // `NO_SINGLETONS` for a non-json write is safe only because
    // `assertSingletonKey` has already refused a non-json document under
    // `_singletons/` in `prepareWrite`: without that, the lookup below would
    // silently answer "not a singleton" for a key that is one.
    const singletons =
      input.type === 'json' && definesSchema === null
        ? await this.schemas.singletonsIn(scopeOf(ctx), { session, cache: batch })
        : NO_SINGLETONS
    await this.assertUnderSingletons(session, ctx, parsed, input, document, singletons)
    this.assertFolderDefault(parsed, input, singletons)

    // The default locale's draft for this key, where this write could need
    // one. Read here rather than where the merge happens, because the *binding*
    // is on this row too and the binding decides what the sanitiser below is
    // even looking for: a schema binds a key, not a locale, so a translation
    // saved without `schema:` on the wire — which is every translation the CLI
    // and the dashboard send — is bound by the row that names one. A batch has
    // read the whole set in one query and hands it down.
    //
    // The *body* half of it is speculative for a single `PUT`: only
    // `schemaName` decides the binding, so the versions query behind this pays
    // for a merge that a key bound to nothing never performs. Two reads on one
    // save of one translation, against a pointer-only variant of this reader
    // for every other caller to ignore.
    const base =
      input.type === 'json' && definesSchema === null && locale !== ctx.project.defaultLocale
        ? (bases ?? (await this.currentBases(session, ctx, [parsed.key])))
        : undefined

    // What that row binds the key to, both halves of it: what binds a key is
    // the default locale's row's *effective* schema, and a row bound only by
    // the component its own body was written under is bound. Reading its
    // `schemaName` alone left every translation of such a key bound to nothing
    // — stored raw, published raw and delivered with its `<script>` intact,
    // while the default locale beside it reported the component and was
    // sanitised correctly (`KeyBinding`).
    const keyBinding: KeyBinding = base?.get(parsed.key)?.binding ?? NO_KEY_BINDING

    // What the row will hold once this write lands: `schema` absent leaves
    // whatever is there, which is what `applyMetadata` does further down.
    const nextSchemaName =
      input.schema !== undefined ? input.schema : (document?.schemaName ?? null)
    const { effectiveSchema } = effectiveSchemaOf(
      {
        key: parsed.key,
        type: input.type,
        schemaName: nextSchemaName,
        // The stamp this row already carries, which is the floor under the
        // four inheritance routes: a save may not silently unbind a body that
        // was written under a component, so the one on the row goes on
        // answering where nothing else does.
        boundSchema: document?.boundSchema ?? null,
      },
      effective.defaultSchema,
      keyBinding,
    )

    // The same answer with both stamps taken out: what the four *documented*
    // inheritance routes say on their own.
    //
    // The refusals below are decided on this rather than on the answer above,
    // and the difference matters. The stamp is the second layer — it catches a
    // route nobody has found yet — and if it were allowed to answer here it
    // would silence the first: `schema: null` on a document bound by nothing
    // else would quietly become a no-op instead of the 422 that tells its
    // author what to do. A backstop that swallows the refusal it backs is
    // worse than no backstop.
    const { effectiveSchema: inheritedSchema } = effectiveSchemaOf(
      { key: parsed.key, type: input.type, schemaName: nextSchemaName, boundSchema: null },
      effective.defaultSchema,
      // The key's stamp goes with the row's own: both are stamps, and the
      // refusal below is the guard they are the layer *under*. Left in, a
      // translation of a stamp-bound key could never be saved with
      // `schema: null` on the wire — which is a no-op on a row that names
      // nothing, and is what the dashboard sends.
      { schemaName: keyBinding.schemaName, boundSchema: null },
    )

    // Against the binding this write will actually have, rather than against
    // the request: whichever of the four routes named it, the answer above is
    // the one the body is about to be measured by.
    this.assertOnlyInstance(parsed, input, effectiveSchema, singletons)

    // And against the binding it has *now*: a write may not take the last one
    // away and supply a body in the same call.
    this.assertStaysBound(parsed, document, effective, base, inheritedSchema)

    // The same rule about the *folder*, for the one write that carries a
    // folder's default: saving an `_index` without one is exactly as much of a
    // removal as deleting it.
    await this.assertFolderStaysBinding(session, ctx, parsed, locale, input)

    // Before the body is validated and before it is hashed (§8.2): the stored
    // body *is* the sanitised one, so `maxLength` is measured on what will be
    // served, `contentHash` is taken over it, and the answer the editor
    // replaces its draft with carries it. The prepared input is rewritten
    // rather than a second body threaded through — a retry re-runs this
    // transaction with the same `PreparedWrite`, and sanitising is idempotent,
    // which is the same property that makes a pull after a push converge.
    if (input.type === 'json' && definesSchema === null && effectiveSchema !== null) {
      const richtext = await this.schemas.richtextPaths(scopeOf(ctx), effectiveSchema, 'current', {
        session,
        cache: batch,
      })
      input.content = sanitiseAt(input.content, richtext)
    }

    // After the policy and before the hash, so a body nobody may write is
    // refused for that reason rather than for its contents, and a body that is
    // refused costs no version.
    await this.assertBodyValid(
      session,
      ctx,
      parsed,
      locale,
      input,
      { definesSchema, effectiveSchema, cache: batch },
      base,
    )

    // After the schema has accepted the shape and still before the hash: a
    // reference is checked against the property the schema marked, so the two
    // answers cannot contradict each other, and a body refused for either
    // reason costs no version.
    const refs = await this.assertReferences(session, ctx, parsed, locale, input, {
      definesSchema,
      effectiveSchema,
      cache: batch,
    })

    // After the references and before the hash, for the same reasons: a pointer
    // is checked against the property the schema marked, and a body refused for
    // either reason costs no version. References first because a `$ref` refusal
    // needs nothing read to be certain of, while an asset's target check is the
    // one that costs a query.
    const assets = await this.assertAssets(session, ctx, input, {
      definesSchema,
      effectiveSchema,
      cache: batch,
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

    // Optimistic concurrency, inside the transaction and against the head this
    // write is about to append to — read anywhere else, the head could move
    // between the check and the write it is checking.
    //
    // `If-Match` asserts that a particular version is *there*, so existence is
    // half the condition. A document that does not exist yet has no head, and a
    // deleted one is a 404 to every reader — `documentFilter` pins
    // `deletedAt: null` and the lookup above deliberately does not, because a
    // header-less write revives. Its last hash is therefore a state the caller
    // cannot still be holding: the delete is exactly the change this header
    // exists to report, and honouring it would revive a document behind the
    // back of everybody who can no longer see it.
    //
    // An unreadable header is refused here too, though `prepareWrite` has
    // already answered 422 for one: this method is exported as a primitive, and
    // a direct caller that skipped that check must not get a condition that
    // silently passes. Through the same function, so one header has one answer
    // — folding it into the 409 below would tell a direct caller to reload and
    // try again about a validator this API could never have issued, which is a
    // loop that cannot end.
    if (input.ifMatch !== undefined) {
      assertIfMatchReadable(input.ifMatch)
      const expected = ifMatchHash(input.ifMatch)
      const present = document !== null && document.deletedAt === null
      if (!present || latest?.contentHash !== expected) {
        throw new WriteConflictException(HEAD_MOVED)
      }
    }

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
            // `null` for every version a save writes; set only by a promotion
            // or a clone (§3.2).
            origin: origin ?? null,
          },
        ],
        { session },
      )
      document.currentVersionId = version._id
      current = version
    }

    // Read before `applyMetadata` overwrites it and compared after: a
    // `searchable` that moved is the one metadata change nothing else on this
    // path announces, and an editor who turns it off on a published page must
    // not leave it in the index for ever.
    const searchableBefore = document.searchable
    applyMetadata(document, input)
    const searchableMoved = document.searchable !== searchableBefore
    // Here and nowhere later: everything assigned below this line is derived
    // from the body, and an array assignment marks its path modified (R8).
    const metadataChanged = document.isModified()
    // Derived from the body rather than from the request: `refs` is what this
    // version points at, so it moves with the content and with nothing else.
    document.refs = refs
    // The same, read the same way (§3.2): the ids this version points at, so a
    // delete is guarded and a Used by panel is answerable without a scan.
    document.assets = assets
    // Derived from the same body and from the schema version this write was
    // validated against (§8.3). A known bound, stated in the route
    // description: changing a component's preview field relabels an instance on
    // its next save, not on the change.
    //
    // `input.content` is the body *as written*, exactly as `refs` is taken from
    // it: the label is a fact about this row, so a translation that omits the
    // preview field has none rather than borrowing the default locale's.
    document.preview = previewOf(
      input.content,
      effectiveSchema === null || input.type !== 'json' || definesSchema !== null
        ? null
        : await this.schemas.previewFieldFor(scopeOf(ctx), effectiveSchema, 'current', {
            session,
            cache: batch,
          }),
    )
    // The binding this body was written under, stamped on the row (§8.5).
    //
    // A copy of a fact rather than the mechanism: `effectiveSchemaOf` resolves
    // the four inheritance routes first and reads this only where all four say
    // nothing, so a folder default that changes still rebinds and a key that is
    // rebound still moves its translations. What the stamp adds is that a row
    // which had a binding can never end up with none — the invariant, held by
    // the row itself rather than by whatever it inherited from.
    //
    // Assigned unconditionally, so a deliberate rebind moves it with the
    // binding rather than pinning the row to the first component it ever saw.
    // `null` is only reachable for a row that has no binding at all, because
    // `assertStaysBound` and `assertFolderStaysBinding` refuse every write that
    // would take the last one away.
    document.boundSchema = effectiveSchema

    // A write to a deleted key revives it: the caller asked for this
    // content to exist at this key, which is exactly what undelete means.
    const revived = document.deletedAt !== null
    document.deletedAt = null
    await document.save({ session })

    // The batch's view of the default locale, kept current by the batch's own
    // writes: a translation later in this push falls back to the body this
    // entry has just established, not to the one the push started from — and
    // is bound by the `schema:` this entry has just established, which is the
    // ordinary shape of a push that creates a page and its translation at once.
    if (bases && locale === ctx.project.defaultLocale) {
      bases.set(parsed.key, {
        content: input.content,
        binding: {
          schemaName: document.schemaName ?? null,
          // The stamp this write has just put down, so a translation later in
          // the same push is bound by whatever bound the row beside it —
          // including the stamp, which is the only thing binding a key whose
          // row names nothing and whose folder names nothing.
          boundSchema: document.boundSchema ?? null,
        },
        live: true,
      })
    }

    if (definesSchema !== null) {
      // Everything this batch had worked out about the environment's schemas
      // was worked out before this write: the name set is a name short, and a
      // validator compiled from the old body is the old rule. Batch-local, so
      // it belongs inside the transaction — unlike the process-wide
      // announcement, which each caller raises once it has committed.
      forgetSchemaBatchCache(batch)
    }

    // What is live: read once here, because the view reports it and — on a
    // revive — the outbox row names it.
    const published = await this.publishedVersion(document, latest, session)

    // A revive of a published document puts it back into delivery without
    // publishing anything, so it is a `content.published` to a consumer, with
    // the version that is serving again. Handed to the caller, which owns the
    // transaction and decides whether this is one row or one item of one.
    const revivedItem: ContentItem | null =
      revived && published ? { key: parsed.key, locale, version: published.number } : null

    return {
      view: withContent(
        toDocumentView(document, {
          current,
          // A save never publishes, so what is live is whatever was live
          // before it — but the response still has to say so, because it is
          // what tells the editor their change is a draft.
          published,
          folderSearchable: effective.searchable,
          folderDefaultSchema: effective.defaultSchema,
          // Off the row this write already read for the merge: the answer the
          // view reports is the one this save was measured against.
          keyBinding,
        }),
        current?.content,
      ),
      created,
      appended,
      revived,
      searchableMoved,
      metadataChanged,
      revivedItem,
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
      throw new NoSuchSchemaException(name, COULD_NOT_SAVE)
    }
  }

  /**
   * What a key under the reserved `_singletons/` folder has to satisfy.
   *
   * Two refusals (§6.6). A key under `_singletons/` may only be *created* for a
   * component that carries the flag: anything else would be arbitrary content
   * stashed at a reserved key. An *existing* document there is left writable
   * whatever the flag says, because §6.6 says turning the flag off leaves the
   * singleton where it is, "a legal instance at a reserved key" — and a
   * document that can be read and served but never saved is not legal, it is
   * frozen. Worse in a push than in the dashboard: a checkout still holding
   * `content/_singletons/settings.en.json` could not push that file or the four
   * hundred beside it. A deleted row counts as absent, so a revive is a create.
   *
   * And a singleton's own key may not carry a `schema` at all — unconditionally,
   * flag or no flag, because the key is the binding and a `schema` there is a
   * statement about this document that the key overrules. `effectiveSchemaOf`
   * now words the binding the same way and needs no set to do it: it used to
   * stop binding when the flag went off, which left this refusal and that
   * resolution disagreeing about the same key, and the leftover instance bound
   * to nothing with a body that had been sanitised against the component.
   *
   * `singletons` was read in the session, like every other refusal that reads
   * the environment: a push that writes the component and its singleton
   * together has to see both.
   */
  private async assertUnderSingletons(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    input: UpsertInput,
    document: DocumentDocument | null,
    singletons: ReadonlySet<string>,
  ): Promise<void> {
    const own = singletonNameOf(parsed.key)
    if (own === null) return
    // The key first, so a key that names no singleton at all hears that rather
    // than a sentence about a binding it does not have.
    if (!singletons.has(own) && !(await this.keyIsLive(session, ctx, parsed.key, document))) {
      throw new FieldValidationException({ key: needsSingletonComponent(own) }, COULD_NOT_SAVE)
    }
    if (input.schema !== undefined && input.schema !== null) {
      throw new FieldValidationException({ schema: SINGLETON_BOUND }, COULD_NOT_SAVE)
    }
  }

  /**
   * Whether this key holds a live document in *any* locale.
   *
   * The key rather than this row, because a binding is a property of the key
   * (`effectiveSchemaOf`) and so is "does this instance exist": the first
   * translation of a leftover instance is not a new document stashed under the
   * reserved folder, and refusing it froze a whole push over one file a
   * checkout legitimately held.
   *
   * The row this write already read answers it without a query whenever it is
   * live, which is every save of an existing instance; the query is paid only
   * on the path that is about to refuse, so an ordinary write never sees it. In
   * the session, so a push that creates the default locale and its translation
   * together sees its own first entry.
   */
  private async keyIsLive(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    document: DocumentDocument | null,
  ): Promise<boolean> {
    if (document !== null && document.deletedAt === null) return true
    const other = await this.documents
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key,
        deletedAt: null,
      })
      .select({ _id: 1 })
      .session(session)
      .lean<{ _id: Types.ObjectId } | null>()
      .exec()
    return other !== null
  }

  /**
   * Refuses a folder that defaults to a singleton component (§6.6).
   *
   * A folder default and "exactly one instance" are contradictory statements
   * whatever the folder holds, so this is a predicate on the `_index` being
   * written rather than a scan of what is under it — no count, and so no race.
   * It has to be here rather than in `assertOnlyInstance`: `FoldersService`
   * gives an `_index` key no `defaultSchema` of its own, so the write that
   * establishes the folder default has no binding for that predicate to look
   * at, and nothing re-checks the documents already in the folder. Without it,
   * naming a singleton on an `_index` made every unbound json document in that
   * folder a second live instance — and then refused their next save, which is
   * the one state worse than refusing the `_index`.
   *
   * Read from the body as `FoldersService` will read it, so a malformed
   * `defaultSchema` — which binds nothing — is refused by nobody.
   */
  private assertFolderDefault(
    parsed: ParsedKey,
    input: UpsertInput,
    singletons: ReadonlySet<string>,
  ): void {
    if (!parsed.isIndex || input.type !== 'json') return
    // A `defaultSchema` under `_schemas/`, `_singletons/` or `_lakes/` is inert
    // (`folderDefaultsApplyTo`), so there is nothing here to contradict — and
    // refusing it would freeze that `_index` over a value nothing reads, which
    // is the state the flag-on refusal beside this one exists to prevent.
    if (!folderDefaultsApplyTo(parsed.key)) return
    const named = parseFolderSettings(input.content).defaultSchema
    if (named !== undefined && singletons.has(named)) {
      throw new FieldValidationException(
        { 'content.defaultSchema': folderCannotDefaultTo(named) },
        COULD_NOT_SAVE,
      )
    }
  }

  /**
   * Refuses a second instance of a singleton component (§6.6).
   *
   * Measured against `effectiveSchema` — the binding this write will actually
   * have — rather than against what the request said, because they are not the
   * same thing and the difference was a hole: a `schema` is sent on the save
   * that establishes a document and left off every save after it, a soft delete
   * keeps `schemaName` on the row, and the flag-on count sees live rows only.
   * So naming the component, deleting the document, turning the flag on and
   * saving the same key again with no `schema` on the wire made a second live
   * instance in four ordinary calls. The same predicate covers the two routes a
   * request cannot state at all: an ancestor `_index`'s `defaultSchema`, and
   * the default locale's row for a translation.
   *
   * The message follows the request rather than the binding: where this write
   * named the component there is a `schema` field to put it under, and where it
   * inherited one there is not, so it lands on `content` (§6.6).
   *
   * The component's own instance is the exception, and is the only key this
   * rule is protecting: two concurrent creates of `_singletons/<name>` collide
   * on the unique `(projectId, envId, key, locale)` index.
   */
  private assertOnlyInstance(
    parsed: ParsedKey,
    input: UpsertInput,
    effectiveSchema: string | null,
    singletons: ReadonlySet<string>,
  ): void {
    if (effectiveSchema === null || !singletons.has(effectiveSchema)) return
    if (parsed.key === singletonKeyOf(effectiveSchema)) return
    const named = input.schema !== undefined && input.schema !== null
    throw new FieldValidationException(
      { [named ? 'schema' : 'content']: singletonLivesAt(effectiveSchema) },
      COULD_NOT_SAVE,
    )
  }

  /**
   * Refuses a write that would leave a bound document bound to nothing.
   *
   * The invariant `boundByFolder` states, on this side of it: no operation may
   * leave a document whose stored body was written under a binding without that
   * binding. There it is a folder's `_index` going; here it is a `schema: null`
   * on the row itself — the only way one write can take a binding away, since
   * every other route (the folder's default, the key's default-locale row, the
   * reserved singleton key) is written down somewhere this request is not.
   *
   * And a write always carries a body, so this *is* the "unbind and supply
   * content in one call" case: the body would be stored exactly as it was sent,
   * published and delivered that way, one request after the same body was
   * sanitised. Refused rather than sanitised against the outgoing component,
   * which would be a rule nobody could state.
   *
   * Measured as the binding *before* against the binding *after*, both through
   * `effectiveSchemaOf` and both with `boundSchema` left out — the stamp is on
   * every bound row, so consulting it here would answer "still bound" for every
   * write and this refusal would never fire. The stamp is the layer *under*
   * this one: it catches a binding that moved by a route with no guard, and
   * must not silence the guard that already exists. So a `schema: null` that
   * unbinds nothing is untouched:
   * a document the folder's default still binds — the dashboard's New instance
   * sends exactly that (§6.4) — and one that never had a binding to lose. A
   * document that does not exist yet has no stored body written under anything,
   * and a soft-deleted one is not served, so neither is a violation and neither
   * is refused.
   *
   * The soft-deleted case is *not* a promise that deleting makes the key
   * writable unbound again: the stamp survives a delete, so the row comes back
   * bound to what it was and its body goes on being sanitised. What the
   * sentence's advice gets out of the way is the document, not the binding —
   * and the component delete counts a stamp-bound row like any other
   * (`countBoundTo`), so the binding has somewhere to point while it does.
   */
  private assertStaysBound(
    parsed: ParsedKey,
    document: DocumentDocument | null,
    effective: EffectiveFolderSettings,
    base: LocaleBases | undefined,
    effectiveSchema: string | null,
  ): void {
    if (effectiveSchema !== null) return
    if (document === null || document.deletedAt !== null) return
    const { effectiveSchema: before } = effectiveSchemaOf(
      // Without the stamp on this side too, so "was it bound before" and "is it
      // bound after" are one question asked twice: the stamp is on every bound
      // row, and reading it here would make the answer always yes.
      {
        key: parsed.key,
        type: document.type,
        schemaName: document.schemaName ?? null,
        boundSchema: null,
      },
      effective.defaultSchema,
      // Neither stamp on this side either: both are stamps, and this guard is
      // the thing they are the layer under.
      { schemaName: base?.get(parsed.key)?.binding.schemaName ?? null, boundSchema: null },
    )
    if (before === null) return
    throw new FieldValidationException({ schema: unbindsDocument(before) }, COULD_NOT_SAVE)
  }

  /**
   * Refuses saving a folder's `_index` without the `defaultSchema` the
   * documents under it are bound by.
   *
   * The same invariant as `boundByFolder` and `assertStaysBound`, on the third
   * and last thing that can take a binding away in one write. `assertStaysBound`
   * above covers a row's own `schema`, and its docblock once called that "the
   * only way one write can take a binding away, since every other route is
   * written down somewhere this request is not" — which is false of exactly
   * this request, because an `_index` *is* where the folder's default is
   * written down. Emptying one was an ordinary 200 that unbound every document
   * in the folder, while *deleting* the very same row was refused 409 naming
   * those same documents. The asymmetry was the whole defect.
   *
   * Through `boundByFolder` — the reader the delete guard already asks — so the
   * 200 and the 409 are one rule asked two ways and cannot drift. Same
   * envelope, same `usedBy`, same sentence.
   *
   * Measured on the *parsed* settings, never on the request: `parseFolderSettings`
   * drops a field it cannot read rather than refusing the body, so
   * `{"defaultSchema": 12345}` and `{"defaultSchema": "NOT A NAME!!"}` both
   * leave the settings without one and both unbind the folder. A well-formed
   * name for a component that does not exist keeps the binding and fails closed
   * on the next save, so it is not a removal and is not refused here.
   *
   * A default replaced by another component's name is not a removal either: the
   * documents move to it, and nothing is left bound to nothing, which is what
   * the invariant says. The default locale's `_index` alone, for the reason the
   * delete guard says: no other locale's row is read for folder settings.
   *
   * Known bound, the same one the delete side already carries: a push that
   * empties an `_index` *and* deletes the documents it binds is refused,
   * because the writes of a batch are applied before its deletions and the
   * documents are still live when this runs. Emptying a folder is two pushes,
   * exactly as deleting one is two steps.
   */
  private async assertFolderStaysBinding(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
  ): Promise<void> {
    if (input.type !== 'json' || locale !== ctx.project.defaultLocale) return
    const folder = indexFolderOf(parsed.key)
    // A `defaultSchema` under `_schemas/`, `_singletons/` or `_lakes/` is inert
    // (`folderDefaultsApplyTo`), so such an `_index` binds nothing.
    if (folder === null || !folderDefaultsApplyTo(parsed.key)) return
    // What the folder will say once this write lands. Present is not a removal,
    // whatever it names.
    if (parseFolderSettings(input.content).defaultSchema !== undefined) return

    const bound = await boundByFolder(this.boundDeps, session, ctx, folder, {
      examples: MAX_USED_BY,
    })
    if (bound.count === 0) return
    throw new InUseException(bound.examples, FOLDER_BINDS_DOCUMENTS)
  }

  /**
   * The body a schema has to accept for this write: its own for the default
   * locale, and its own merged over the default locale's for any other.
   *
   * The same rule delivery resolves with (§4.9), through the same function, for
   * the reason `effectiveSchemaOf` is shared: what a reader is served is the
   * merge, so the merge is the thing that either satisfies the schema or does
   * not. Measured on its own, a translation that omits a required field is
   * refused for a hole nobody could ever see — starting a translation is an
   * empty body, and a schema with one `required` field made that impossible —
   * while a translation that *sets* the field to a number is refused either
   * way, because the override is what wins in a merge.
   *
   * The default locale's *current draft*, because this is a save and a save is
   * measured against drafts throughout (§3.1 of the components spec): the two
   * locales of a page move together in one push, and against the published body
   * a translation of an unpublished page could never be saved at all. Publishing
   * asks the same question against what is live.
   *
   * In the caller's session, like every other read this write depends on. That
   * buys a consistent snapshot rather than exclusion — this transaction never
   * writes the default locale's row, so a concurrent change to it does not
   * conflict and can commit in between — but it is what makes the body this
   * write was measured against the one this transaction saw, and it is what
   * lets a push measure a translation against the default locale the same push
   * is writing.
   *
   * A key with no default-locale document at all merges over nothing, so the
   * translation is measured on its own — which is right: there is no fallback
   * for a reader to receive either. `mergedBody` reports that as `null`
   * fallbacks rather than an empty list, so a refusal is not attributed to a
   * document this environment does not have.
   *
   * `fallbacks` travels back with the body because a refusal has to be able to
   * say so: a failure at a path the translation does not supply is one the
   * translator cannot fix, and `attributeFallbacks` words it that way.
   */
  private async resolvedBody(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    locale: string,
    content: unknown,
    shared: SharedPaths,
    whole: WholePaths,
    bases?: LocaleBases,
  ): Promise<ResolvedBody> {
    if (locale === ctx.project.defaultLocale) return { body: content, fallbacks: null }

    // Before the merge, and refused rather than dropped: a push that silently
    // lost what a file says would be diffed as changed on the very next pull,
    // for ever (§5). About the request rather than about the result, which is
    // why it is in front of the merge and not inside it — and so before the
    // bases are read, which is why the sentence can name a default locale this
    // key has no document in. That reads as the direction it is: the field
    // belongs to that locale, so the fix is to write it there.
    const held = sharedIn(content, shared)
    if (held.length > 0) {
      const fields: FieldErrors = {}
      for (const path of held) fields[`content.${path}`] = sharedField(ctx.project.defaultLocale)
      throw new FieldValidationException(fields, COULD_NOT_SAVE)
    }

    // A batch has read every base it needs in one query and keeps the map
    // current as it writes, so an entry of a push costs nothing here; a single
    // `PUT` pays the two reads for the one key it is about.
    const found = bases ?? (await this.currentBases(session, ctx, [key]))
    return mergedBody(hasLiveBase(found, key), found.get(key)?.content, content, shared, whole)
  }

  /**
   * The same answer for a whole batch: the default locale's current body for
   * each of `keys`, in two queries.
   *
   * Public because a push builds it once and hands it back down through
   * `writeInSession`, exactly as it does the folder settings and the schema
   * cache. Without it a push of five hundred translations would issue a
   * thousand reads inside the transaction — the cost `publishedBases` refuses
   * on the publish side, on the surface with the largest batch cap in the
   * system. A long transaction is also the one most likely to lose a write
   * conflict and run the whole callback again, which doubles the bill.
   *
   * In the session, for the reason every other read of a push is: the entries
   * this batch has already applied are part of the answer.
   */
  async currentBases(
    session: ClientSession,
    ctx: ContentContext,
    keys: string[],
  ): Promise<LocaleBases> {
    return defaultLocaleBodies(
      { documents: this.documents, versions: this.versions },
      ctx,
      keys,
      'current',
      session,
    )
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
   *
   * What is measured is `resolvedBody`, not the request's own: for a locale
   * other than the project's default the body a reader receives is the merge,
   * so the merge is what has to satisfy the schema. A refusal is keyed by the
   * merged body's path, which is the translation's own field when the
   * translation set it and an inherited one otherwise — and `required` names a
   * property that is in neither body. `attributeFallbacks` is what keeps the
   * second kind from reading as the translator's mistake.
   */
  private async assertBodyValid(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
    binding: WriteBinding,
    bases?: LocaleBases,
  ): Promise<void> {
    if (input.type !== 'json') return

    if (binding.definesSchema !== null) {
      // A schema document is checked by compiling it, and a schema lives in the
      // default locale and nowhere else (§2.1), so there is nothing to resolve.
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
      // After the compile, because a schema ajv will not build has nothing to
      // measure: the depth and the cycle are facts about a graph of schemas
      // that each individually work.
      const composition = await this.schemas.assertComposable(
        ctx,
        binding.definesSchema,
        input.content,
        session,
        binding.cache,
      )
      if (composition) throw new FieldValidationException(composition, COULD_NOT_SAVE)
      // §6.6: "exactly one" has to be an API rule or it is a suggestion, and
      // the moment the flag goes on is the only moment anybody is holding the
      // component. Counted exactly, by the database: the listing's bounded scan
      // is a report and may under-count, and this is a decision — one that read
      // zero past the bound and let a second live instance be created.
      //
      // Reading in the session does *not* settle this one, and it is the only
      // refusal on this path where that is true: this count and a concurrent
      // save of an instance elsewhere touch different documents, so neither
      // transaction conflicts with the other and both commit — flag on, plus an
      // instance outside `_singletons/`. A unique index cannot close it either,
      // because the binding it would have to cover may live in an ancestor
      // `_index` body or on the default locale's row, so there is no field to
      // index. Closing it would take a version guard on the component's own row
      // (re-read `_schemas/<name>` at the end of this transaction and abort if
      // it moved); the window is narrow, the state it produces is visible —
      // the library row counts it and the delete guard names it — and the
      // *other* refusal, which is a predicate rather than a count, is
      // race-free, so it is documented rather than closed.
      if (isSingletonSchema(input.content)) {
        const elsewhere = await this.instancesElsewhere(session, ctx, binding.definesSchema)
        if (elsewhere > 0) {
          throw new FieldValidationException(
            { 'content.x-quillet.singleton': deleteOtherInstances(elsewhere) },
            COULD_NOT_SAVE,
          )
        }
        // And the folders, which the count above cannot see: an empty folder
        // whose `_index` names this component holds no instance today and binds
        // every json document written into it tomorrow. Refused here rather
        // than loosening `assertFolderDefault`, so the contradictory state is
        // never created at all — otherwise an `_index` the API itself accepted
        // could never be saved again, not even to change its title, and a
        // checkout holding that file could not push anything.
        //
        // Read unbounded, for the reason the count beside it is exact: this is
        // the other half of one decision, and a truncated read of it said yes
        // where it meant no. Every locale, because `assertFolderDefault`
        // refuses an `_index` naming a singleton in every locale — the pair
        // has to agree about which folders count, or one of them freezes a
        // document the other one accepted.
        const folders = await this.folders.foldersDefaultingTo(
          ctx.project._id,
          ctx.environment._id,
          binding.definesSchema,
          session,
        )
        if (folders.length > 0) {
          throw new FieldValidationException(
            { 'content.x-quillet.singleton': changeFolderDefaults(folders.length) },
            COULD_NOT_SAVE,
          )
        }
      }
      return
    }

    const effectiveSchema = binding.effectiveSchema
    if (effectiveSchema === null) return

    // Before ajv, and on the body as written rather than on the merge: a
    // `_component` on a group is a property the *author* put there, and an
    // inherited one was refused when the default locale was saved. Before,
    // because ajv catches the same mistake only where the group happens to
    // close itself — and then as "Unknown field `_component`", which says
    // nothing about why that name in particular is not theirs to use.
    const strays = strayComponentsAt(
      input.content,
      await this.schemas.groupPaths(scopeOf(ctx), effectiveSchema, 'current', {
        session,
        cache: binding.cache,
      }),
    )

    // Read before the body is resolved, because the merge and the refusal are
    // the same question asked of the same set: the paths this schema says
    // belong to the document rather than to one language (§5).
    const shared = await this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'current', {
      session,
      cache: binding.cache,
    })
    // And the paths that fall back as one, off the same descent: a plural is
    // measured as the reader will get it, its own or the default's whole.
    const whole = await this.schemas.wholePaths(scopeOf(ctx), effectiveSchema, 'current', {
      session,
      cache: binding.cache,
    })
    const resolved = await this.resolvedBody(
      session,
      ctx,
      parsed.key,
      locale,
      input.content,
      shared,
      whole,
      bases,
    )
    const check = await this.schemas.check(ctx, effectiveSchema, 'current', resolved.body, {
      session,
      cache: binding.cache,
    })
    // What a widget says about the body that ajv cannot, on the same merge and
    // attributed the same way: a translation that inherits its template text
    // is told which locale's text is wrong. Asked only of a schema that could
    // be measured with — a missing or broken one has nothing to say here.
    const widgets =
      check.outcome === 'ok' || check.outcome === 'invalid'
        ? attributeFallbacks(
            await this.schemas.checkWidgets(
              ctx,
              effectiveSchema,
              'current',
              { merged: resolved.body, stored: input.content, locale },
              { session, cache: binding.cache },
            ),
            input.content,
            resolved.fallbacks,
            ctx.project.defaultLocale,
          )
        : {}
    switch (check.outcome) {
      case 'ok':
        // The widgets and the strays, if there are any: ajv had nothing to add.
        if (strays || Object.keys(widgets).length > 0) {
          throw new FieldValidationException({ ...widgets, ...strays }, COULD_NOT_SAVE)
        }
        return
      // Only a folder default can be missing here: a document's own `schema` is
      // refused by `assertSchemaBindable` before this runs. The strays are not
      // reported alongside: nothing measured the body, so a group is a guess.
      case 'missing':
        throw new NoSuchSchemaException(effectiveSchema, COULD_NOT_SAVE)
      case 'broken':
        throw new FieldValidationException(
          { schema: brokenSchema(effectiveSchema) },
          COULD_NOT_SAVE,
        )
      case 'invalid':
        // One answer for both, so a body with a stray `_component` *and* a
        // type error costs one round trip rather than two. The strays win a
        // shared path: on a group that closes itself ajv also has something to
        // say there, and "`_component` names a component" is the half that
        // says why that name in particular is not the author's. ajv wins over
        // a widget at a shared path: a value of the wrong shape is the mistake
        // to fix first.
        throw new FieldValidationException(
          {
            ...widgets,
            ...attributeFallbacks(
              check.fields,
              input.content,
              resolved.fallbacks,
              ctx.project.defaultLocale,
            ),
            ...strays,
          },
          COULD_NOT_SAVE,
        )
    }
  }

  /**
   * The references in a body: refused where they may not point, checked where
   * the schema says what they must point at, and returned for `refs[]`.
   *
   * Three passes over one list, in this order. The refusals come first because
   * they are about the *key* — itself, a folder index, a schema — and need
   * nothing read to be certain of; a caller who wrote both kinds of mistake
   * hears about the one no lookup could excuse. The typed checks come second
   * and are the only ones that cost queries. Everything found is extracted
   * either way (§4.1): a `{ "$ref": … }` the schema never marked is still what
   * delivery inlines and still what a deletion is guarded by.
   *
   * A schema document is skipped entirely. Its `$ref`s name *schemas* — that is
   * what `bareRefsIn` reads them as — and collecting them here would have a
   * schema guard the deletion of whatever document happened to share the name.
   *
   * The body as written, not the merge a translation resolves to: a refusal
   * here names a `$ref` the author put there, and an inherited one was checked
   * when the default locale was saved.
   */
  private async assertReferences(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
    binding: WriteBinding,
  ): Promise<string[]> {
    if (input.type !== 'json' || binding.definesSchema !== null) return []

    const references = collectReferences(input.content)
    const refused: FieldErrors = {}
    for (const reference of references) {
      const reason = refusedReference(reference.key, parsed.key)
      if (reason) refused[referenceField(reference.path)] ??= reason
    }
    if (Object.keys(refused).length > 0) {
      throw new FieldValidationException(refused, COULD_NOT_SAVE)
    }

    // No early return on an empty list: a body whose only pointer is a link
    // holds no `{ "$ref": … }` and still has a target to check.
    if (binding.effectiveSchema === null) return refKeysOf(references)

    const links = await this.schemas.linkPaths(scopeOf(ctx), binding.effectiveSchema, 'current', {
      session,
      cache: binding.cache,
    })
    // After ajv has agreed each link is an object and before any target is
    // read: a malformed link is the caller's to fix and should cost no query.
    const bad = validateLinks(input.content, links, parsed.key)
    if (bad) throw new FieldValidationException(bad, COULD_NOT_SAVE)

    // A link says only "a document", which is exactly what `"*"` asks: it must
    // exist and it must be json. Which component it happens to be is the
    // site's business rather than the schema's (§8.4).
    const linked = linkRefsOf(input.content, links)
    const properties = await this.schemas.referenceProperties(
      ctx,
      binding.effectiveSchema,
      'current',
      { session, cache: binding.cache },
    )
    await this.assertTargets(
      session,
      ctx,
      locale,
      input.content,
      references,
      properties,
      linked.map((reference) => ({ ...reference, ref: '*' })),
    )
    // A link's target is a reference for every purpose but delivery: it is in
    // `refs[]`, so the delete guard and the references route cover it, and
    // `collectReferences` never sees it because it is not a `{ "$ref": … }`.
    return refKeysOf([...references, ...linked])
  }

  /**
   * The asset pointers in a body: refused where they can never resolve, checked
   * where the schema says what they must hold, and returned for `assets[]`
   * (§8.1, §8.3).
   *
   * Every pointer is extracted whether or not the schema marks its slot. An
   * unmarked one is still what delivery inlines and still what a deletion is
   * guarded by — the permissive rule an unmarked `$ref` gets — so the return
   * value is the whole body's ids and only the marked slots are checked.
   *
   * Two refusals come before anything is read, because neither needs a lookup
   * to be certain of: an id outside the grammar can never name a row whatever
   * the schema says, and a schema document holds rules rather than content, so a
   * `{ "$asset" }` in one is a pointer nothing would ever inline. Both are
   * reported per path and the first per path wins, as the reference refusals are.
   *
   * Scope, which is the one thing here that is not the reference rule: an asset
   * belongs to a *project* (§2) while a document belongs to an environment, so
   * the rows are read by `projectId` alone. A document in `staging` may point at
   * the same logo as one in `main`, and neither save reads the other's
   * environment — there is only one asset to find.
   *
   * The *schema* is read in the session, as everything else on this path is: a
   * push may carry `_schemas/page` and a document bound to it in one batch, and
   * a read outside the transaction would find no schema and check nothing —
   * worse, it would leave that answer in the batch cache for the validator to
   * find. The *asset rows* are read outside it, because nothing in this
   * transaction writes one: an upload is its own request and has committed.
   */
  private async assertAssets(
    session: ClientSession,
    ctx: ContentContext,
    input: UpsertInput,
    binding: WriteBinding,
  ): Promise<string[]> {
    if (MARKDOWN_TYPES.has(input.type)) return this.assertMarkdownAssets(ctx, input)
    if (input.type !== 'json') return []
    const references = collectAssetReferences(input.content)
    if (references.length === 0) return []

    const refused: FieldErrors = {}
    for (const reference of references) {
      const at = referenceField(reference.path)
      if (binding.definesSchema !== null) refused[at] ??= SCHEMA_HOLDS_NO_ASSET
      else if (!isAssetId(reference.id)) refused[at] ??= NOT_AN_ASSET_ID
      else {
        // What this use says about the file is body data like any other, and
        // no JSON Schema describes it — the slot is an open object, so a
        // `decorative: 'yes'` would otherwise be saved and read back as a
        // description that is never announced. Refused under the key it is
        // about (`content.hero.alt`), which is where the form editor shows it.
        const problem = assetUseProblem(reference.raw)
        if (problem) refused[`${at}.${problem.key}`] ??= problem.message
      }
    }
    if (Object.keys(refused).length > 0) {
      throw new FieldValidationException(refused, COULD_NOT_SAVE)
    }

    if (binding.effectiveSchema !== null) {
      const properties = await this.schemas.assetProperties(
        ctx,
        binding.effectiveSchema,
        'current',
        { session, cache: binding.cache },
      )
      const typed = references
        .map((reference) => ({
          ...reference,
          mark: assetPropertyAt(properties, reference.path, input.content),
        }))
        .filter(
          (reference): reference is AssetReference & { mark: AssetProperty } =>
            reference.mark !== null,
        )
      if (typed.length > 0) {
        // One query for the whole body, as the reference targets are read.
        const rows = await this.assets.byIds(ctx.project._id, [
          ...new Set(typed.map((reference) => reference.id)),
        ])
        const byId = new Map(rows.map((row) => [row._id, row]))
        const fields: FieldErrors = {}
        for (const { path, id, mark } of typed) {
          const at = referenceField(path)
          const asset = byId.get(id)
          // One sentence per path, the first one found winning, as the
          // reference refusals are reported: an author holding five mistakes is
          // holding them in five inputs.
          const reason = asset ? assetRefusal(mark, asset) : noAsset(id)
          if (reason !== null) fields[at] ??= reason
        }
        if (Object.keys(fields).length > 0) {
          throw new FieldValidationException(fields, COULD_NOT_SAVE)
        }
      }
    }
    return assetIdsOf(references)
  }

  /**
   * The assets a Markdown or plain-text body names, by URL (§4).
   *
   * A string body has no schema and no paths, so none of the JSON walk's
   * questions apply: nothing marks a slot, nothing says what a slot may hold,
   * and there is no key to refuse under but `content`. Two things are still
   * true of it — the file has to exist in this project, and it has to be
   * public, because a private file's URL is signed and expires and a body
   * holding one would work until it did not.
   *
   * The ids are what `assets[]` holds, which is what the delete guard and the
   * references route read: a Markdown document that uses a photo protects it
   * exactly as a JSON one does, and neither had to be told about the other.
   *
   * A URL on another host or in another project never reaches here — the
   * matcher is anchored on what this deployment emits for this project — so a
   * link to somebody else's image is a link, and stays one.
   */
  private async assertMarkdownAssets(ctx: ContentContext, input: UpsertInput): Promise<string[]> {
    const references = collectMarkdownAssetReferences(
      input.content,
      this.assetUrls.matcherFor(ctx.project.slug, ctx.project.previousSlugs),
    )
    if (references.length === 0) return []
    const rows = await this.assets.byIds(
      ctx.project._id,
      references.map((reference) => reference.id),
    )
    const byId = new Map(rows.map((row) => [row._id, row]))
    for (const { id } of references) {
      const asset = byId.get(id)
      // One sentence, under `content`, and the first one found wins: there is
      // one field, so a list of five would be five messages in one box.
      const reason =
        asset === undefined
          ? noAsset(id)
          : asset.visibility === 'private'
            ? PRIVATE_IN_MARKDOWN
            : null
      if (reason !== null) {
        throw new FieldValidationException({ [referenceField('')]: reason }, COULD_NOT_SAVE)
      }
    }
    return assetIdsOf(references)
  }

  /**
   * Every reference the schema typed, checked against the document it names.
   *
   * One query for the whole body, in the session, because a push may have
   * written the target moments earlier and a read outside the transaction
   * would not see it. Locale is not a per-reference decision (§4.1): the target
   * is read in the requesting document's locale and, failing that, in the
   * project's default — which is what delivery's fallback will do when it
   * resolves the same reference.
   */
  private async assertTargets(
    session: ClientSession,
    ctx: ContentContext,
    locale: string,
    /**
     * The body the references came out of, which is what tells two components
     * in one block list apart: `quote.rel` and `snippet.rel` are one path and
     * may name different schemas (§4.2).
     */
    content: unknown,
    references: ContentReference[],
    properties: Awaited<ReturnType<SchemasService['referenceProperties']>>,
    /**
     * References the schema typed by something other than `x-quillet.ref` —
     * today, links. Appended rather than merged into `references` so the
     * locale rule, the one query and the `notJson` sentence are shared while
     * the two kinds keep their own paths.
     */
    extra: (ContentReference & { ref: string })[] = [],
  ): Promise<void> {
    const typed = [
      ...references
        .map((reference) => ({
          ...reference,
          ref: referenceNameAt(properties, reference.path, content),
        }))
        .filter(
          (reference): reference is ContentReference & { ref: string } => reference.ref !== null,
        ),
      ...extra,
    ]
    if (typed.length === 0) return

    const defaultLocale = ctx.project.defaultLocale
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: { $in: [...new Set(typed.map((reference) => reference.key))] },
        locale: { $in: [...new Set([locale, defaultLocale])] },
      })
      // Deleted rows too, sorted out below: a deleted row is not a document a
      // reference may point at, but it is still where its key's binding is
      // written down (`defaultLocaleBindings`).
      .select({ key: 1, locale: 1, type: 1, schemaName: 1, boundSchema: 1, deletedAt: 1 })
      .session(session)
      .lean<
        {
          key: string
          locale: string
          type: string
          schemaName?: string | null
          boundSchema?: string | null
          deletedAt?: Date | null
        }[]
      >()
      .exec()

    const byKey = new Map<string, (typeof rows)[number]>()
    for (const row of rows.filter((row) => (row.deletedAt ?? null) === null)) {
      // The requesting locale wins where both exist; the default fills the gap.
      if (!byKey.has(row.key) || row.locale === locale) byKey.set(row.key, row)
    }
    // And what each key is *bound* to, which is the default locale's row
    // whatever the chosen one says: a schema binds a key, not a locale, and the
    // row that wins above is the one whose translation names nothing. Off the
    // query already made, which asked for both locales.
    const boundByKey = new Map<string, KeyBinding>(
      rows
        .filter((row) => row.locale === defaultLocale)
        .map((row) => [
          row.key,
          { schemaName: row.schemaName ?? null, boundSchema: row.boundSchema ?? null },
        ]),
    )
    // The target's *own* binding, resolved the way its own view reports it —
    // a component in a folder whose `_index` names `hero` is a hero, even
    // though nothing on the row says so, and a target under `_singletons/` is
    // its component's instance for the same reason.
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      [...byKey.keys()],
      defaultLocale,
    )

    const fields: FieldErrors = {}
    for (const reference of typed) {
      const at = referenceField(reference.path)
      const target = byKey.get(reference.key)
      if (!target) {
        fields[at] ??= noDocumentAt(reference.key)
        continue
      }
      // `"*"` accepts any document, so the only thing left to ask is whether it
      // has a body a reference could stand in for at all.
      if (reference.ref === '*') {
        if (target.type !== 'json') fields[at] ??= notJson(reference.key)
        continue
      }
      const { effectiveSchema } = effectiveSchemaOf(
        {
          key: target.key,
          type: target.type,
          schemaName: target.schemaName ?? null,
          boundSchema: target.boundSchema ?? null,
        },
        settings.get(target.key)?.defaultSchema ?? null,
        boundByKey.get(target.key) ?? NO_KEY_BINDING,
      )
      if (effectiveSchema !== reference.ref) {
        fields[at] ??= notOfSchema(reference.key, reference.ref)
      }
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_SAVE)
  }

  /**
   * How many json documents this component is in force for, outside its own
   * singleton key.
   *
   * Exact, and counted by the database (`countBoundTo`). It used to be the
   * bounded scan the listing and the validate action share (§8.3), on the
   * argument that the number in the refusal should be the number the library
   * row shows — but the two questions are not the same question. The listing
   * *reports*, and a report that stops at `MAX_SCANNED` says so; this one
   * *decides*, and a decision that stops there reads zero past the bound and
   * lets a second live instance of a singleton be created in four ordinary
   * calls, with no race at all.
   */
  private async instancesElsewhere(
    session: ClientSession,
    ctx: ContentContext,
    name: string,
  ): Promise<number> {
    const bound = await countBoundTo(this.boundDeps, session, ctx, [name], {
      exclude: [singletonKeyOf(name)],
    })
    return bound.count
  }

  /** What the shared scan needs, in the one place this service assembles it. */
  private get boundDeps(): BoundDeps {
    return { documents: this.documents, folders: this.folders }
  }

  /**
   * Everything still bound to any of these components, for the delete guard.
   *
   * Today's `refs[]` guard covers documents that *point* at a key; a component
   * is not pointed at, it is *bound to* — by a document's own `schema`, by a
   * folder's `defaultSchema`, by being its singleton, or by another schema that
   * embeds or references it. Without this, deleting `_schemas/hero` succeeded
   * and left every instance naming a schema the environment no longer had
   * (§8.5).
   *
   * Two reads, covering the five ways to be bound: one exact `countBoundTo`,
   * which answers the row's own name, the reserved key, the key's binding, the
   * folder default and the row's own stamp together, and names the first
   * `MAX_USED_BY` of them; and one read of the environment's schema bodies for
   * the schema-to-schema half. The count is *exact* on purpose — this decides a
   * refusal, and the bounded scan it used to ask reported zero past
   * `MAX_SCANNED`, so a component with a folder-inherited instance at a
   * later-sorting key was deletable.
   *
   * The stamp is the fifth because `effectiveSchemaOf` made it one: a row it
   * binds is an instance whatever route bound it, and this guard exists so that
   * no instance is left naming a component the environment no longer has.
   *
   * `any` rather than `usedBy.length`, because the two are not the same number:
   * a refusal names the first fifty and counts all of them.
   *
   * `going` is what the same call is about to remove, as `assertKeysFree`'s is:
   * a push that deletes a section of a site deletes the pages and the
   * components they are built from together, and a dependant that will not be
   * there either is not a reason to refuse.
   */
  private async componentDependants(
    session: ClientSession | null,
    ctx: ContentContext,
    names: string[],
    going: { key: string; locale: string }[] = [],
  ): Promise<{ any: boolean; usedBy: InUseReferrer[] }> {
    if (names.length === 0) return { any: false, usedBy: [] }
    const leaving = new Set(going.map((target) => identityOf(target.key, target.locale)))
    // A set rather than a scan of what is already there: the two reads below
    // can find the same document by different routes.
    const seen = new Set<string>()
    const found: InUseReferrer[] = []
    const add = (key: string, locale: string): void => {
      const identity = identityOf(key, locale)
      if (leaving.has(identity) || seen.has(identity)) return
      seen.add(identity)
      found.push({ key, locale })
    }

    // Bound by the row, by the reserved key, by the key's default-locale row or
    // by a folder — one exact count, with the first fifty named.
    const bound = await countBoundTo(this.boundDeps, session, ctx, names, {
      singletonKey: true,
      going,
      examples: MAX_USED_BY,
    })
    for (const row of bound.examples) add(row.key, row.locale)

    // Bound by another component, which is a schema naming this one.
    const bodies = await this.schemas.bodiesIn(scopeOf(ctx), 'current', { session })
    const graph = embedGraphOf(bodies)
    let embedded = false
    for (const [other, body] of bodies) {
      if (names.includes(other)) continue
      const embeds = (graph.get(other) ?? []).some((edge) => names.includes(edge.name))
      const references = referencesAnyOf(body, names)
      if (!embeds && !references) continue
      const key = SCHEMAS_PREFIX + other
      if (!leaving.has(identityOf(key, ctx.project.defaultLocale))) embedded = true
      add(key, ctx.project.defaultLocale)
    }

    // By key and then by locale, which is the order every other listing of
    // documents answers in: the reads above find the same key in different
    // ways, so without it the order would be an artefact of which read happened
    // to see a row first.
    return {
      any: bound.count > 0 || embedded,
      usedBy: found
        .sort((a, b) => (a.key === b.key ? (a.locale < b.locale ? -1 : 1) : a.key < b.key ? -1 : 1))
        .slice(0, MAX_USED_BY),
    }
  }

  /** The component half of the same refusal, for whatever keys are going. */
  private async assertComponentsFree(
    session: ClientSession | null,
    ctx: ContentContext,
    keys: string[],
    going: { key: string; locale: string }[] = [],
  ): Promise<void> {
    const names = keys
      .map((key) => schemaNameOf(key))
      .filter((name): name is string => name !== null)
    const { any, usedBy } = await this.componentDependants(session, ctx, names, going)
    if (any) throw new InUseException(usedBy, COMPONENT_IN_USE)
  }

  /**
   * Refuses removing an `_index` whose `defaultSchema` is what binds the
   * documents under it.
   *
   * The invariant `boundByFolder` states: no operation may leave a document
   * whose stored body was written under a binding without that binding. This is
   * the half about a folder. Deleting the *component* was already refused 409
   * naming those very documents (`assertComponentsFree`); deleting the folder
   * that binds them to it answered 204 with no guard and no rebind, so every
   * one of them was bound to nothing from that moment, and the next ordinary
   * save stored its rich text raw, published it and delivered it. The
   * asymmetry was the whole defect, and this is the missing half of it — the
   * same envelope and the same `usedBy`, so the two refusals read alike.
   *
   * Only the default locale's `_index` is guarded, because only that row is
   * read for folder settings (`effectiveSettingsFor`): an `_index` in any other
   * locale binds nothing, and refusing it would be a refusal about nothing.
   *
   * `going` is what the same call is about to remove, as the two guards above
   * it have: a push that deletes a folder deletes the documents in it too, and
   * a document that will not be there either is not left unbound.
   *
   * Per target rather than in one query: an `_index` delete is rare and a push
   * carrying several of them is rarer still, while one query per folder is what
   * keeps each refusal able to name the documents *that* folder binds.
   */
  private async assertFolderBindingsFree(
    session: ClientSession | null,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
    going: { key: string; locale: string }[] = [],
  ): Promise<void> {
    for (const target of targets) {
      if (target.locale !== ctx.project.defaultLocale) continue
      const folder = indexFolderOf(target.key)
      // A `defaultSchema` under `_schemas/`, `_singletons/` or `_lakes/` is
      // inert (`folderDefaultsApplyTo`), so such an `_index` binds nothing and
      // there is nothing here to refuse.
      if (folder === null || !folderDefaultsApplyTo(target.key)) continue
      const bound = await boundByFolder(this.boundDeps, session, ctx, folder, {
        going,
        examples: MAX_USED_BY,
      })
      if (bound.count === 0) continue
      throw new InUseException(bound.examples, FOLDER_BINDS_DOCUMENTS)
    }
  }

  /**
   * Refuses the call when live content still points at any of these keys.
   *
   * A key rather than a key and a locale: a reference carries no locale of its
   * own (§4.1), so a referrer resolves to whichever translation exists — and
   * deleting the one it was resolving to would break the page just as surely as
   * deleting all of them.
   *
   * `going` is what the same call is about to remove. A push that deletes a
   * section of a site deletes the pages and the components they are built from
   * together, and a referrer that will not be there either is not a reason to
   * refuse.
   */
  private async assertKeysFree(
    session: ClientSession | null,
    ctx: ContentContext,
    keys: string[],
    going: { key: string; locale: string }[] = [],
  ): Promise<void> {
    if (keys.length === 0) return
    const usedBy = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        refs: { $in: keys },
        deletedAt: null,
        ...(going.length > 0
          ? { $nor: going.map((target) => ({ key: target.key, locale: target.locale })) }
          : {}),
      })
      .select({ key: 1, locale: 1 })
      .sort({ key: 1, locale: 1 })
      .limit(MAX_USED_BY)
      .session(session)
      .lean<InUseReferrer[]>()
      .exec()
    if (usedBy.length === 0) return
    throw new InUseException(usedBy.map((row) => ({ key: row.key, locale: row.locale })))
  }

  /**
   * The same guard for a whole batch of deletions, as one answer.
   *
   * Only the entries that will actually remove something are guarded: a push
   * re-sending a deletion it already applied answers `not-found`, and being
   * refused for a key that is not there — because some body still names it —
   * would make the second run of an idempotent push fail where the first
   * succeeded.
   */
  async assertDeletableAll(
    session: ClientSession,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
  ): Promise<void> {
    if (targets.length === 0) return
    const live = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.key, locale: target.locale })),
      })
      .select({ key: 1, locale: 1 })
      .session(session)
      .lean<{ key: string; locale: string }[]>()
      .exec()
    const keys = [...new Set(live.map((row) => row.key))]
    await this.assertKeysFree(session, ctx, keys, targets)
    await this.assertComponentsFree(session, ctx, keys, targets)
    // The rows that are actually there, for the reason above: a push re-sending
    // a deletion it already applied must not be refused for a folder whose
    // `_index` is already gone.
    await this.assertFolderBindingsFree(session, ctx, live, targets)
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
   * The current version of each live document named, as a client would have
   * recorded it: the number and hash `sync/diff` reports as
   * `remoteVersion`/`remoteHash`, keyed by `identityOf` — the same symbol the
   * caller reads the map back through, so the two ends cannot spell it
   * differently.
   *
   * Absent from the map covers the three ways of holding nothing a caller could
   * have based a write on: no such document, a deleted one, and one with no
   * version yet.
   *
   * Two queries for the whole batch rather than two per entry — the rows in one
   * `$or`, their current versions in one `$in`. The caller checks bases inside
   * the transaction that is about to write, so this runs holding that
   * transaction's locks; five hundred entries at two round trips each is the
   * difference between a push and an outage.
   */
  async headsOf(
    session: ClientSession,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
  ): Promise<Map<string, { version: number; hash: string }>> {
    const heads = new Map<string, { version: number; hash: string }>()
    if (targets.length === 0) return heads

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.key, locale: target.locale })),
      })
      .select({ key: 1, locale: 1, currentVersionId: 1 })
      .session(session)
      .lean<{ key: string; locale: string; currentVersionId?: Types.ObjectId | null }[]>()
      .exec()

    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, contentHash: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; number: number; contentHash: string }[]>()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (version) {
        heads.set(identityOf(row.key, row.locale), {
          version: version.number,
          hash: version.contentHash,
        })
      }
    }
    return heads
  }

  /**
   * The heads of a set of keys **with their bodies** — what a promotion copies.
   *
   * `headsOf`'s sibling rather than a flag on it: every other caller of
   * `headsOf` wants two fields per row to compare a hash, and shipping bodies
   * to them would make a five-hundred-entry base check a five-hundred-body
   * read. Two queries whatever the set holds, exactly as `headsOf` is.
   *
   * A key the source does not hold — no row, a deleted row, or a row with no
   * current version — is simply **absent** from the map, which is what turns it
   * into a deletion in the target (§5.2 step 2).
   */
  async sourceHeadsOf(
    session: ClientSession,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
  ): Promise<Map<string, SourceHead>> {
    const heads = new Map<string, SourceHead>()
    if (targets.length === 0) return heads

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.key, locale: target.locale })),
      })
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
      })
      .session(session)
      .lean<SourceRow[]>()
      .exec()

    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, contentHash: 1, content: 1 })
          .session(session)
          .lean<{ _id: Types.ObjectId; number: number; contentHash: string; content: unknown }[]>()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (!version) continue
      heads.set(identityOf(row.key, row.locale), {
        key: row.key,
        locale: row.locale,
        type: row.type,
        title: row.title ?? null,
        order: row.order ?? 0,
        tags: row.tags ?? [],
        searchable: row.searchable ?? null,
        schemaName: row.schemaName ?? null,
        version: version.number,
        hash: version.contentHash,
        content: version.content,
      })
    }
    return heads
  }

  /**
   * The transactional part of a single delete.
   *
   * A delete is two writes, and they are one decision: the key's binding is
   * stamped onto the translations that resolve through this row, and then the
   * row is marked deleted (`rebindTranslations`). Held apart, a write landing
   * between them was never stamped — and a stamp that commits without its
   * delete rebinds rows nothing asked to rebind. `sync/bulk` reaches
   * `removeInSession` inside the push's own transaction; this is the other
   * route to it, and it holds one for the same reason.
   *
   * `withTransaction` rather than a manual start/commit/abort, exactly as
   * `writeOnce` does: it retries the whole callback on the transient errors a
   * replica set can raise mid-election. The callback assigns rather than
   * appends, so a retry answers about the run that committed.
   */
  private async removeOnce(
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    checked: EffectiveFolderSettings,
  ): Promise<RemoveOutcome> {
    const session = await this.connection.startSession()
    try {
      let outcome: RemoveOutcome = NOT_DELETED
      await session.withTransaction(async () => {
        outcome = await this.removeInSession(session, ctx, parsed, locale, checked, true)
        if (!outcome.deleted) return
        // After the last write of the transaction (§5): the webhook row commits
        // with the delete or not at all.
        await this.outbox.enqueue(session, {
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          type: 'content.deleted',
          occurredAt: outcome.at,
          data: {
            items: [{ key: parsed.key, locale, wasPublished: outcome.wasPublished }],
          },
        })
      })
      return outcome
    } finally {
      await session.endSession()
    }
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
        // After the last write of the transaction (§5), and only here: this is
        // the single-document path, so a revive is one delivery with one item.
        // `sync/bulk` collects the items instead and writes one row per push.
        if (outcome.revivedItem) {
          await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.published',
            occurredAt: new Date(),
            data: { items: [outcome.revivedItem] },
          })
        }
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
 * Tells the process that a schema document changed, if this key is one.
 *
 * After the commit, and shaped like `announceSettings` for the same reason: the
 * only listener drops the compiled validators held for this environment, and an
 * invalidation raised *inside* the transaction is one a concurrent request can
 * answer. It clears the cache, that request compiles a referrer against the
 * still-uncommitted — so still old — schema and caches the result under a key
 * the commit does not move, and the stale validator is then answered with for
 * as long as the cache holds it.
 *
 * `emitAsync`, so the 200 is evidence the process has forgotten rather than a
 * promise that it is about to. Raised on a delete as well as a save: a schema
 * that is gone is a rule the environment no longer has.
 */
export async function announceSchema(
  events: EventEmitter2,
  ctx: ContentContext,
  key: string,
): Promise<void> {
  const name = schemaNameOf(key)
  if (name === null) return
  const event: SchemaChangedEvent = {
    projectId: String(ctx.project._id),
    envId: String(ctx.environment._id),
    name,
  }
  await events.emitAsync(SCHEMA_CHANGED, event)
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

/**
 * Tells the search index that a document's own `searchable` moved.
 *
 * After the transaction and awaited, exactly as a publish announces itself:
 * the 200 is the caller's evidence that the change is in force. Only when the
 * value actually moved — a `PUT` that re-sent the same `searchable` changed
 * nothing for anyone to re-read, and raising it anyway would reindex the
 * document on every save.
 *
 * Shared by the single write and the push, so the two cannot disagree about
 * when a flag has moved.
 */
export async function announceSearchable(
  events: EventEmitter2,
  ctx: ContentContext,
  key: string,
  locale: string,
  moved: boolean,
): Promise<void> {
  if (!moved) return
  const event: SearchableChangedEvent = {
    projectId: ctx.project._id.toString(),
    envId: ctx.environment._id.toString(),
    key,
    locale,
  }
  await events.emitAsync(SEARCHABLE_CHANGED, event)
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
