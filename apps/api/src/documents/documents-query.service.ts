import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, QueryFilter, Types } from 'mongoose'
import { escapeRegExp } from '../assets/inputs'
import { FieldValidationException } from '../common/errors/field-error'
import { isTimeLimitExceeded } from '../db/time-limit'
import { linkRefsOf } from '../schemas/links'
import { defaultLocaleBindings } from './bases'
import { collectReferences } from '../schemas/references'
import { newSchemaBatchCache, SchemasService } from '../schemas/schemas.service'
import { documentFilter, scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import {
  decodeCursor,
  decodeVersionCursor,
  encodeCursor,
  encodeVersionCursor,
  NO_SUCH_DOCUMENT,
  parsePrefix,
  parseRequestKey,
  resolveLocale,
} from './inputs'
import { ABOVE_EVERY_KEY, INDEX_KEY } from './key.util'
import { DocumentVersion, type DocumentVersionDocument } from './schemas/document-version.schema'
import { Document, type DocumentDocument } from './schemas/document.schema'
import {
  effectiveSchemaOf,
  NO_KEY_BINDING,
  toDocumentView,
  toVersionView,
  withContent,
  type DocumentView,
  type DocumentVersionView,
  type ReferencesView,
} from './views'

/** What `GET /documents` was asked for, before any of it has been checked. */
export type ListQuery = {
  prefix?: string
  locale?: string
  type?: string
  /** Already bounded by the controller: 1 to `MAX_LIMIT`. */
  limit: number
  cursor?: string
  /** Folder `_index` rows too. Off by default: they are settings, not content. */
  includeIndex?: boolean
}

/** One page of a listing, and where the next one starts. */
export type DocumentPage = {
  items: DocumentView[]
  /** `null` when this page was the last one. */
  nextCursor: string | null
}

/** What `GET /versions/{key}` was asked for, already bounded by the controller. */
export type HistoryQuery = {
  locale?: string
  /** 1 to `MAX_VERSIONS`. */
  limit: number
  cursor?: string
  /** Whether each entry carries its body. */
  bodies: boolean
}

/** One page of a history, and where the next one starts. */
export type VersionPage = {
  items: DocumentVersionView[]
  /** `null` when this page was the last one. */
  nextCursor: string | null
}

/** What a search is asked for (§6.5), before any of it has been checked. */
export type SearchQuery = {
  /** Matched as text, never as a pattern: 1 to `MAX_SEARCH_QUERY` characters. */
  q: string
  type?: string
  prefix?: string
  locale?: string
  /** 1 to `MAX_SEARCH_RESULTS`; `DEFAULT_SEARCH_RESULTS` when left out. */
  limit?: number
}

/** The longest query a search takes, as the longest title a document may have. */
export const MAX_SEARCH_QUERY = 200
export const DEFAULT_SEARCH_RESULTS = 20
/** The cap §6.5 sets: a search is for finding a document, not for reading an environment. */
export const MAX_SEARCH_RESULTS = 50

/**
 * How long Mongo may spend on one search before giving it up, in milliseconds.
 *
 * The match is an unanchored regex no index serves, so `MAX_SEARCH_RESULTS`
 * caps what is *returned* but not what is *read*: a query that matches
 * nothing scans every document in the environment. An assistant may call this
 * many times a minute, so the scan is bounded in time as well — five seconds,
 * far beyond what a search of any environment Quillet is meant for takes, and
 * short enough that a pathological one cannot hold a connection from the pool.
 */
const SEARCH_MAX_TIME_MS = 5_000

const COULD_NOT_SEARCH = 'Could not search the documents.'
const SEARCH_TOO_SLOW =
  'The search took too long. Narrow it with a prefix, a type or a locale, and try again.'
const COULD_NOT_LIST = 'Could not list the documents.'
const COULD_NOT_READ = 'Could not read the document.'
const COULD_NOT_LIST_REFERENCES = 'Could not list the references.'

/**
 * How many places one answer names.
 *
 * Four times the cap on the 409 (§4.3): this is the panel somebody opens to go
 * and fix them, so it can afford to be longer than the sentence that refused a
 * delete. It is still a cap — "used by two thousand pages" is a number, not a
 * list anybody reads.
 */
export const MAX_REFERENCES = 200

/**
 * The read side of the content API: one document, one history, one page.
 *
 * Separate from `DocumentsService` because the two have opposite shapes — the
 * write path is one transaction with a strict order of checks, and this is
 * three queries with a strict budget. Keeping them in one file made it too
 * easy for a read to quietly grow a write.
 */
@Injectable()
export class DocumentsQueryService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
  ) {}

  /** One document with its current body, or 404. */
  async get(ctx: ContentContext, key: string, locale: string | undefined): Promise<DocumentView> {
    const parsed = parseRequestKey(key, COULD_NOT_READ)
    const wanted = resolveLocale(ctx.project, locale, COULD_NOT_READ)

    const document = await this.documents.findOne(documentFilter(ctx, parsed.key, wanted)).exec()
    if (!document) throw new NotFoundException(NO_SUCH_DOCUMENT)

    // Both pointers in one query: they are usually the same version, and even
    // when they are not, a read is not the place to spend a second round trip.
    const pointers = [document.currentVersionId, document.publishedVersionId].filter(
      (id): id is NonNullable<typeof id> => id !== null && id !== undefined,
    )
    const [versions, effective, bound] = await Promise.all([
      pointers.length ? this.versions.find({ _id: { $in: pointers } }).exec() : Promise.resolve([]),
      this.folders.effectiveSettings(
        ctx.project._id,
        ctx.environment._id,
        parsed.key,
        ctx.project.defaultLocale,
      ),
      // The key's binding, which a translation that names none of its own is
      // measured against everywhere else. Costs nothing for the default
      // locale's own read, or for a row that names its schema.
      defaultLocaleBindings(this.documents, scopeOf(ctx), [document]),
    ])
    const byId = new Map(versions.map((version) => [String(version._id), version]))
    const current = document.currentVersionId
      ? (byId.get(String(document.currentVersionId)) ?? null)
      : null

    return withContent(
      toDocumentView(document, {
        current,
        published: document.publishedVersionId
          ? (byId.get(String(document.publishedVersionId)) ?? null)
          : null,
        folderSearchable: effective.searchable,
        folderDefaultSchema: effective.defaultSchema,
        keyBinding: bound.get(parsed.key) ?? NO_KEY_BINDING,
      }),
      current?.content,
    )
  }

  /**
   * A page of the document's history, newest first.
   *
   * Paginated and bodiless by default, because it was neither: a document
   * edited daily for a year answered with a year of bodies, in one response, to
   * draw a list of dates. Keyset on `number` descending rather than `skip` —
   * versions are append-only, so a write between two pages would shift a
   * counted offset by one and hide an entry.
   *
   * A deleted document still has a history: deleting is a statement about what
   * the key serves now, not a claim that the content never existed, and the
   * versions are what a restore would be made of.
   */
  async history(ctx: ContentContext, key: string, query: HistoryQuery): Promise<VersionPage> {
    const parsed = parseRequestKey(key, COULD_NOT_READ)
    const wanted = resolveLocale(ctx.project, query.locale, COULD_NOT_READ)
    const after = decodeVersionCursor(query.cursor, COULD_NOT_READ)

    const document = await this.documents
      // Not `documentFilter`, deliberately: this is the one read that wants a
      // deleted row, for the reason above.
      .findOne({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        key: parsed.key,
        locale: wanted,
      })
      .select({ _id: 1 })
      .exec()
    if (!document) throw new NotFoundException(NO_SUCH_DOCUMENT)

    const filter: QueryFilter<DocumentVersionDocument> = { documentId: document._id }
    // Strictly below: the cursor names the last entry of the previous page, and
    // resuming at it would repeat it.
    if (after !== null) filter.number = { $lt: after }

    // One more than asked for, purely to learn whether there is a next page.
    const found = this.versions
      .find(filter)
      .sort({ number: -1 })
      .limit(query.limit + 1)
    if (!query.bodies) found.select({ content: 0 })
    const rows = await found.exec()

    const page = rows.slice(0, query.limit)
    const last = page[page.length - 1]
    return {
      items: page.map((version) => toVersionView(version, query.bodies)),
      nextCursor: rows.length > query.limit && last ? encodeVersionCursor(last.number) : null,
    }
  }

  /**
   * Everything in this environment that points at `key`, and where it does.
   *
   * An answer rather than a 404 for a key that holds nothing: the question is
   * about the *referrers*, and a dangling reference — a component deleted
   * before this rule existed, an untyped `$ref` typed by hand — is exactly the
   * case somebody opens this panel to find. The `locale` is validated and then
   * not used as a filter, because a reference carries no locale of its own
   * (§4.1): every translation that names the key is a place it is used.
   *
   * The paths come from walking each referrer's *current* version, the same
   * body `refs[]` was extracted from — so the index says which documents to
   * read and the bodies say where, and neither has to be trusted alone.
   */
  async references(
    ctx: ContentContext,
    key: string,
    locale: string | undefined,
  ): Promise<ReferencesView> {
    const parsed = parseRequestKey(key, COULD_NOT_LIST_REFERENCES)
    resolveLocale(ctx.project, locale, COULD_NOT_LIST_REFERENCES)

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        refs: parsed.key,
        deletedAt: null,
      })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        schemaName: 1,
        boundSchema: 1,
        preview: 1,
        currentVersionId: 1,
      })
      .sort({ key: 1, locale: 1 })
      .limit(MAX_REFERENCES)
      .lean<
        {
          key: string
          locale: string
          type: string
          schemaName?: string | null
          boundSchema?: string | null
          preview?: string | null
          currentVersionId?: Types.ObjectId | null
        }[]
      >()
      .exec()

    const versionIds = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ content: 1 })
          .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
          .exec()
      : []
    const contentOf = new Map(versions.map((version) => [String(version._id), version.content]))

    // The referrers' own bindings, for the link paths below: a component in a
    // folder whose `_index` names `hero` is a hero, even though nothing on the
    // row says so.
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
    )
    // One cache for the request, as a push and a publish each have: without it
    // the first descent of every schema name resolves each bare `$ref` from
    // Mongo once per path it is reachable down — which on a five-level graph is
    // thousands of reads inside one GET. With it, the whole route costs one
    // read per distinct `(mode, name)` and each schema is walked once.
    const cache = newSchemaBatchCache()
    // And their bindings, one query for the whole scan: a translation names no
    // schema of its own, and a referrer with no binding has no link paths to
    // read — so without this a link written in a translation is missing from
    // this answer while the save that wrote it checked the very same link.
    const bound = await defaultLocaleBindings(this.documents, scopeOf(ctx), rows)

    const usedBy: ReferencesView['usedBy'] = []
    for (const row of rows) {
      const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
      const { effectiveSchema } = effectiveSchemaOf(
        {
          key: row.key,
          type: row.type,
          schemaName: row.schemaName ?? null,
          boundSchema: row.boundSchema ?? null,
        },
        settings.get(row.key)?.defaultSchema ?? null,
        bound.get(row.key) ?? NO_KEY_BINDING,
      )
      // A link is a pointer the schema marked rather than a `{ "$ref": … }` in
      // the body (§8.4), so the places one document points at another are the
      // two lists together.
      const places = [
        ...collectReferences(content),
        ...(effectiveSchema
          ? linkRefsOf(
              content,
              await this.schemas.linkPaths(scopeOf(ctx), effectiveSchema, 'current', { cache }),
            )
          : []),
      ]
      for (const reference of places) {
        if (reference.key !== parsed.key) continue
        if (usedBy.length >= MAX_REFERENCES) return { usedBy }
        // The referrer's own label, off the row this scan already read: the
        // panel this answers is a list of pages somebody is about to open, and
        // a key is not what they recognise them by.
        usedBy.push({
          key: row.key,
          locale: row.locale,
          path: reference.path,
          preview: row.preview ?? null,
        })
      }
    }
    return { usedBy }
  }

  /**
   * A page of the environment's documents, without their bodies.
   *
   * Three queries whatever the page holds: the rows, their current versions in
   * one `$in`, and the folder settings of every key at once. A listing is what
   * a dashboard tree and a CLI status both open with, so an N+1 here would be
   * felt on every single one.
   */
  async list(ctx: ContentContext, query: ListQuery): Promise<DocumentPage> {
    const prefix = parsePrefix(query.prefix, COULD_NOT_LIST)
    const cursor = decodeCursor(query.cursor, COULD_NOT_LIST)
    // A filter rather than a default: a listing without `locale` spans them
    // all. It is still checked, so a typo answers rather than returning
    // nothing at all.
    if (query.locale !== undefined && query.locale !== '') {
      resolveLocale(ctx.project, query.locale, COULD_NOT_LIST)
    }

    const conditions: QueryFilter<DocumentDocument>[] = [
      {
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        // Folder metadata is not content: the dashboard tree and the CLI
        // checkout both read `_index` through the folder settings rather than
        // as a row of their own. Task 11's delivery `list` uses them for the
        // folder titles it draws.
        ...(query.includeIndex ? {} : { key: { $not: INDEX_KEY } }),
      },
    ]
    if (prefix !== '') {
      conditions.push({ key: { $gte: prefix, $lt: prefix + ABOVE_EVERY_KEY } })
    }
    if (query.locale) conditions.push({ locale: query.locale })
    if (query.type) conditions.push({ type: query.type })
    if (cursor) {
      // Keyset rather than `skip`: a page is found by the sort index instead of
      // counted through, and a document written between two pages cannot shift
      // the rest of the listing by one.
      conditions.push({
        $or: [{ key: { $gt: cursor.key } }, { key: cursor.key, locale: { $gt: cursor.locale } }],
      })
    }

    // One more than asked for, purely to learn whether there is a next page.
    const rows = await this.documents
      .find({ $and: conditions })
      .sort({ key: 1, locale: 1 })
      .limit(query.limit + 1)
      .lean()
      .exec()

    const page = rows.slice(0, query.limit)
    const items = await this.viewsOf(ctx, page)
    const last = page[page.length - 1]
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ key: last.key, locale: last.locale })
          : null,
    }
  }

  /**
   * The environment's current documents whose key, title or preview label
   * holds `q`, newest change first (§6.5).
   *
   * Deliberately simple: a case-insensitive substring match, not ranked and
   * not full text. The delivery search index is the wrong backing — it holds
   * published content only, and only for projects that switched search on —
   * while an assistant's work is mostly drafts, so this reads the rows a
   * listing reads, drafts and published alike. `q` is text, never a pattern:
   * it is escaped before it reaches `$regex`, so `a.*` finds a title that says
   * `a.*` and nothing else.
   *
   * The key, the title and the preview because those are the three things a
   * document is called: the key in a URL, the title an editor gave it, and the
   * preview the dashboard's tree labels it with. All three live on the row, so
   * no body is read to answer.
   *
   * `type`, `prefix` and `locale` narrow it exactly as they narrow `list` — a
   * locale is a filter, checked so a typo answers, and no locale is every
   * locale. The prefix is the one condition an index can use (the key range
   * inside `projectId, envId, key`); the match itself is an unanchored regex,
   * which no index serves, so the cap keeps what it returns to one page and
   * `SEARCH_MAX_TIME_MS` keeps what it may read to a few seconds.
   * Folder `_index` rows are left out, as a listing leaves them out.
   */
  async search(ctx: ContentContext, query: SearchQuery): Promise<DocumentView[]> {
    const q = query.q
    if (q.length === 0) {
      throw new FieldValidationException(
        { query: 'Enter something to search for.' },
        COULD_NOT_SEARCH,
      )
    }
    if (q.length > MAX_SEARCH_QUERY) {
      throw new FieldValidationException(
        { query: `Use at most ${MAX_SEARCH_QUERY} characters.` },
        COULD_NOT_SEARCH,
      )
    }
    const limit = query.limit ?? DEFAULT_SEARCH_RESULTS
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_RESULTS) {
      throw new FieldValidationException(
        { limit: `Ask for between 1 and ${MAX_SEARCH_RESULTS} documents.` },
        COULD_NOT_SEARCH,
      )
    }
    const prefix = parsePrefix(query.prefix, COULD_NOT_SEARCH)
    if (query.locale !== undefined && query.locale !== '') {
      resolveLocale(ctx.project, query.locale, COULD_NOT_SEARCH)
    }

    const pattern = { $regex: escapeRegExp(q), $options: 'i' }
    const conditions: QueryFilter<DocumentDocument>[] = [
      {
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        key: { $not: INDEX_KEY },
      },
      { $or: [{ key: pattern }, { title: pattern }, { preview: pattern }] },
    ]
    if (prefix !== '') {
      conditions.push({ key: { $gte: prefix, $lt: prefix + ABOVE_EVERY_KEY } })
    }
    if (query.locale) conditions.push({ locale: query.locale })
    if (query.type) conditions.push({ type: query.type })

    const rows = await this.documents
      .find({ $and: conditions })
      // `_id` second: two saves inside one millisecond share an `updatedAt`,
      // and an ObjectId still says which row was made later.
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit)
      .maxTimeMS(SEARCH_MAX_TIME_MS)
      .lean()
      .exec()
      .catch((err: unknown) => {
        // A 503, as the other "not now" answers are: nothing about the request
        // was wrong, and what to change is said in the sentence a model reads.
        if (isTimeLimitExceeded(err)) {
          throw new HttpException(
            { error: 'unavailable', message: SEARCH_TOO_SLOW },
            HttpStatus.SERVICE_UNAVAILABLE,
          )
        }
        throw err
      })
    return this.viewsOf(ctx, rows)
  }

  /**
   * The views of a page of rows, without their bodies.
   *
   * Three queries whatever the page holds: their current and published
   * versions in one `$in`, the folder settings of every key at once, and the
   * key bindings of the page's translations. Shared by `list` and `search`,
   * which differ only in which rows they pick.
   */
  private async viewsOf(ctx: ContentContext, page: readonly Document[]): Promise<DocumentView[]> {
    // Both pointers of every row in one `$in`: a listing that fetched the
    // published versions separately would double the query count of the page
    // the dashboard tree opens with.
    const versionIds = page
      .flatMap((row) => [row.currentVersionId, row.publishedVersionId])
      .filter((id): id is NonNullable<typeof id> => id !== null && id !== undefined)

    const [versions, settings, bound] = await Promise.all([
      versionIds.length
        ? this.versions
            .find({ _id: { $in: versionIds } })
            .select({ number: 1, contentHash: 1 })
            .lean()
            .exec()
        : Promise.resolve([]),
      this.folders.effectiveSettingsFor(
        ctx.project._id,
        ctx.environment._id,
        page.map((row) => row.key),
        ctx.project.defaultLocale,
      ),
      // One query for the whole page, and none for a page of the default
      // locale or of rows that name their own schema.
      defaultLocaleBindings(this.documents, scopeOf(ctx), page),
    ])
    const versionById = new Map(versions.map((version) => [String(version._id), version]))

    return page.map((row) =>
      toDocumentView(row, {
        current: row.currentVersionId
          ? (versionById.get(String(row.currentVersionId)) ?? null)
          : null,
        published: row.publishedVersionId
          ? (versionById.get(String(row.publishedVersionId)) ?? null)
          : null,
        folderSearchable: settings.get(row.key)?.searchable ?? true,
        folderDefaultSchema: settings.get(row.key)?.defaultSchema ?? null,
        keyBinding: bound.get(row.key) ?? NO_KEY_BINDING,
      }),
    )
  }
}
