import { Types, type ClientSession, type Model } from 'mongoose'
import type { ContentContext, ContentScope } from './context'
import { deepMergeWithFallbacks, NO_SHARED_PATHS, type SharedPaths } from './merge'
import type { DocumentVersionDocument } from './schemas/document-version.schema'
import type { DocumentDocument } from './schemas/document.schema'

/**
 * The default locale's row for one key: the body behind the pointer asked
 * for, and the schema that row binds the key to.
 *
 * Both come off one query, and both are about the *key* rather than about one
 * locale. `content` is what a translation merges over; `schemaName` is what it
 * is bound by when its own row names nothing, which is every translation the
 * CLI writes (`effectiveSchemaOf`).
 */
export type LocaleBase = {
  /** `undefined` where the row holds nothing at the pointer asked for. */
  content: unknown
  schemaName: string | null
}

/**
 * The default locale's row for each of a set of keys.
 *
 * A key the environment has no default-locale *document* for is absent from the
 * map. A key whose document is there but holds nothing at the pointer asked for
 * — a default locale that has not been published yet — is present with a
 * `content` of `undefined`. The two merge to the same body and say different
 * things about whose mistake a failure is, which is what `mergedBody` is for.
 */
export type LocaleBases = Map<string, LocaleBase>

/**
 * Which version of the default locale a caller is asking about.
 *
 * A save measures against drafts, because the two locales of a page move
 * together in one push (§3.1); a publish measures against what is live,
 * because that is what a reader merging over it will get. The validate report
 * asks whichever question it is reporting on.
 */
export type BasePointer = 'current' | 'published'

/** A body to measure, and which of its fields were not the author's own. */
export type ResolvedBody = {
  body: unknown
  /**
   * The merge's fallback paths, or `null` when nothing was resolved — the
   * default locale's own save, and a key with no default-locale row at all.
   */
  fallbacks: string[] | null
}

/** The two collections every reader of a default-locale body needs. */
export type DocumentModels = {
  documents: Model<DocumentDocument>
  versions: Model<DocumentVersionDocument>
}

/** A version pointer as a row carries it: set, cleared, or never written. */
type IdOrNull = Types.ObjectId | null

/**
 * The default locale's body for each key, in two queries.
 *
 * One function because save, publish and the validate report are contractually
 * required to resolve a translation the same way (§4.9, components §3.1), and
 * four implementations of "find the default-locale rows, collect one pointer,
 * read those versions" is four chances for one surface to accept what another
 * refuses. They had already drifted: three narrowed on `type: 'json'` and the
 * fourth did not.
 *
 * `type: 'json'` is that narrowing, decided here and once. The locales of a key
 * share a type, so it only ever excludes a base no merge could have used
 * anyway — `deepMergeWithFallbacks` hands back the override whole when either
 * side is not an object.
 *
 * Two queries for the whole set rather than two per key: a push of five hundred
 * translations and a release of two hundred pages both run inside one
 * transaction, and a long transaction is also the one most likely to lose a
 * write conflict and be run again.
 *
 * `session` is the caller's, where there is one. That buys a consistent
 * snapshot rather than exclusion — none of these transactions writes the
 * default locale's row — but it is what lets a push measure a translation
 * against the default locale the same push is establishing.
 */
export async function defaultLocaleBodies(
  models: DocumentModels,
  ctx: ContentContext,
  keys: string[],
  pointer: BasePointer,
  session?: ClientSession | null,
): Promise<LocaleBases> {
  const bases: LocaleBases = new Map()
  if (keys.length === 0) return bases

  const rows = await models.documents
    .find({
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
      type: 'json',
      key: { $in: [...new Set(keys)] },
      locale: ctx.project.defaultLocale,
    })
    // `schemaName` too: the binding is the key's, and the row that decides it
    // is exactly this one (`effectiveSchemaOf`). It comes off the query the
    // merge already issues rather than a second read per translation.
    .select({ key: 1, schemaName: 1, currentVersionId: 1, publishedVersionId: 1 })
    .session(session ?? null)
    .lean<
      {
        key: string
        schemaName?: string | null
        currentVersionId?: IdOrNull
        publishedVersionId?: IdOrNull
      }[]
    >()
    .exec()

  const idOf = (row: { currentVersionId?: IdOrNull; publishedVersionId?: IdOrNull }) =>
    pointer === 'published' ? row.publishedVersionId : row.currentVersionId
  const ids = rows.map(idOf).filter((id): id is Types.ObjectId => id !== null && id !== undefined)
  const versions = ids.length
    ? await models.versions
        .find({ _id: { $in: ids } })
        .select({ content: 1 })
        .session(session ?? null)
        .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
        .exec()
    : []
  const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

  for (const row of rows) {
    const id = idOf(row)
    // Every row that exists gets an entry, even one with nothing behind the
    // pointer — a default locale that has not published yet is still a
    // document the author can be sent to, and `undefined` merges over nothing
    // exactly as an absent key would. What the map's *absence* means is the
    // stronger statement: this environment has no default locale for the key.
    bases.set(row.key, {
      content: id ? contentById.get(String(id)) : undefined,
      schemaName: row.schemaName ?? null,
    })
  }
  return bases
}

/** The fields a row has to carry for its binding to be resolvable. */
export type BindableRow = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
}

/**
 * The schema each key is bound to by its *default locale's* row.
 *
 * The read half of "a schema binds a key, not a locale": every surface that
 * reports or enforces a binding needs this, and `effectiveSchemaOf` takes it
 * between the row's own name and the folder's default.
 *
 * One query for a whole page, and none at all for a page that cannot need one.
 * The rows themselves say which keys are in question — a json row, in another
 * locale, naming no schema of its own — so the narrowing lives here rather
 * than in each of the four callers, and a listing of the default locale (or of
 * md pages, or of rows that all name their own) never leaves the caller's
 * existing queries behind.
 *
 * A key absent from the result has no default-locale json row to be bound by;
 * so does one whose row names nothing. Both mean the same to
 * `effectiveSchemaOf`, which then falls through to the folder's default.
 */
export async function defaultLocaleSchemas(
  documents: Model<DocumentDocument>,
  scope: ContentScope,
  rows: readonly BindableRow[],
  session?: ClientSession | null,
): Promise<Map<string, string | null>> {
  const wanted = new Set(
    rows
      .filter(
        (row) =>
          row.type === 'json' &&
          (row.schemaName ?? null) === null &&
          row.locale !== scope.defaultLocale,
      )
      .map((row) => row.key),
  )
  if (wanted.size === 0) return new Map()

  const found = await documents
    .find({
      projectId: new Types.ObjectId(scope.projectId),
      envId: new Types.ObjectId(scope.envId),
      deletedAt: null,
      type: 'json',
      locale: scope.defaultLocale,
      key: { $in: [...wanted] },
    })
    .select({ key: 1, schemaName: 1 })
    .session(session ?? null)
    .lean<{ key: string; schemaName?: string | null }[]>()
    .exec()
  return new Map(found.map((row) => [row.key, row.schemaName ?? null]))
}

/**
 * The body a reader will be served for one document, and what of it was
 * inherited.
 *
 * `hasBase` rather than `base !== undefined`, because the two cases are
 * different answers to a translator. A key whose default locale is *there*
 * resolves to the merge, and a failure at a path the translation does not
 * supply is one only the other locale can fix — `attributeFallbacks` words it
 * that way, and it is true even when the default locale is empty or has
 * published nothing: the fix is still in `en`. A key with no default-locale
 * document at all is the case where it is not: telling the author "Inherited
 * from en: …" would send them to a document this environment does not have.
 * `null` fallbacks is what says so.
 */
export function mergedBody(
  hasBase: boolean,
  base: unknown,
  content: unknown,
  shared: SharedPaths = NO_SHARED_PATHS,
): ResolvedBody {
  if (!hasBase) return { body: content, fallbacks: null }
  const merged = deepMergeWithFallbacks(base, content, '', shared)
  return { body: merged.merged, fallbacks: merged.fallbacks }
}
