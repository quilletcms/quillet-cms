import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Connection, Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { contentHash } from './content-hash'
import type { ContentContext } from './context'
import { FoldersService } from './folders.service'
import { COULD_NOT_SAVE, parseRequestKey, resolveLocale } from './inputs'
import type { ParsedKey } from './key.util'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { assertMayWrite } from './sync-source'
import { toDocumentView, withContent, type DocumentView } from './views'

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
  message?: string
}

/** The message on a document that is not there, or not there any more. */
export const NO_SUCH_DOCUMENT = 'No such document.'

const COULD_NOT_DELETE = 'Could not delete the document.'

/**
 * How many times a write may lose a race before giving up.
 *
 * Two writers appending to the same document collide on the unique
 * `(documentId, number)` index — by design, because the alternative is two
 * version 4s and a forked history. The loser has to re-read and try again, and
 * three attempts is far past what a real collision needs while still being a
 * bound rather than a spin.
 */
const MAX_ATTEMPTS = 3

@Injectable()
export class DocumentsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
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
    const parsed = parseRequestKey(input.key)
    const locale = resolveLocale(ctx.project, input.locale)
    assertContentMatchesType(parsed, input.type, input.content)

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.writeOnce(ctx, parsed, locale, input)
      } catch (err) {
        // A lost race, not a bad request: re-read and append after whoever won.
        if (attempt < MAX_ATTEMPTS && isLostRace(err)) continue
        throw err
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

    const document = await this.documents
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        locale: wanted,
        deletedAt: null,
      })
      .exec()
    if (!document) throw new NotFoundException(NO_SUCH_DOCUMENT)

    await assertMayWrite(this.folders, ctx, parsed)

    document.deletedAt = new Date()
    await document.save()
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

  /** One attempt at the transactional part: steps 4 to 7 of the write. */
  private async writeOnce(
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
  ): Promise<DocumentView> {
    const projectId = ctx.project._id
    const envId = ctx.environment._id
    const session = await this.connection.startSession()

    try {
      let view: DocumentView | undefined
      // `withTransaction` rather than a manual start/commit/abort: it also
      // retries the whole callback on the transient errors a replica set can
      // raise mid-election, which a hand-rolled version silently would not.
      await session.withTransaction(async () => {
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

        const effective = await assertMayWrite(this.folders, ctx, parsed)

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

        document ??= (
          await this.documents.create(
            [{ ...filter, type: input.type, createdBy: actorRef(ctx.actor) }],
            { session },
          )
        )[0]

        let current = latest
        if (!latest || latest.contentHash !== hash) {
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

        view = withContent(
          toDocumentView(document, {
            current,
            // A save never publishes, so what is live is whatever was live
            // before it — but the response still has to say so, because it is
            // what tells the editor their change is a draft.
            published: await this.publishedVersion(document, latest, session),
            folderSearchable: effective.searchable,
          }),
          current?.content,
        )
      })

      // Unreachable: `withTransaction` propagates whatever the callback threw.
      // Present so the return type is honest without a non-null assertion.
      if (!view) throw new Error('The document transaction committed nothing.')
      return view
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
 */
function isLostRace(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'code' in err && err.code === WRITE_CONFLICT) {
    return true
  }
  return (
    isDuplicateKeyOn(err, 'number') ||
    isDuplicateKeyOn(err, 'key') ||
    isDuplicateKeyOn(err, 'locale')
  )
}
