import { Types, type ClientSession, type Model } from 'mongoose'
import type { ContentContext, ContentScope } from './context'
import {
  deepMergeWithFallbacks,
  NO_SHARED_PATHS,
  NO_WHOLE_PATHS,
  type SharedPaths,
  type WholePaths,
} from './merge'
import type { DocumentVersionDocument } from './schemas/document-version.schema'
import type { DocumentDocument } from './schemas/document.schema'
import type { KeyBinding } from './views'

/**
 * The default locale's row for one key: the body behind the pointer asked
 * for, and the schema that row binds the key to.
 *
 * Both come off one query, and both are about the *key* rather than about one
 * locale. `content` is what a translation merges over; `binding` is what it is
 * bound by when its own row names nothing, which is every translation the CLI
 * writes (`effectiveSchemaOf`).
 *
 * `binding` is both halves of that row, never its `schemaName` alone: what
 * binds the key is the row's *effective* schema, and a row bound only by its
 * stamp is bound (`KeyBinding`).
 *
 * The two halves do not agree about a *deleted* row, which is why `live` is
 * here. A soft-deleted default locale has no body for anything to merge over —
 * it is not there any more — but it is still where the key's binding is
 * written down, and `defaultLocaleBindings` says why that half goes on being
 * read.
 */
export type LocaleBase = {
  /** `undefined` where the row holds nothing at the pointer asked for. */
  content: unknown
  binding: KeyBinding
  /** Whether the row is still there, rather than soft-deleted. */
  live: boolean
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
      // Deleted rows included, and sorted out below: the *binding* half of this
      // read survives a delete (`defaultLocaleBindings`), and the body half
      // does not. One query for both, rather than a second one for the rarer
      // half.
      type: 'json',
      key: { $in: [...new Set(keys)] },
      locale: ctx.project.defaultLocale,
    })
    // The binding too, both halves of it: the binding is the key's, and the row
    // that decides it is exactly this one (`effectiveSchemaOf`). It comes off
    // the query the merge already issues rather than a second read per
    // translation.
    .select({
      key: 1,
      schemaName: 1,
      boundSchema: 1,
      deletedAt: 1,
      currentVersionId: 1,
      publishedVersionId: 1,
    })
    .session(session ?? null)
    .lean<
      {
        key: string
        schemaName?: string | null
        boundSchema?: string | null
        deletedAt?: Date | null
        currentVersionId?: IdOrNull
        publishedVersionId?: IdOrNull
      }[]
    >()
    .exec()

  const isLive = (row: { deletedAt?: Date | null }) => (row.deletedAt ?? null) === null
  const idOf = (row: {
    deletedAt?: Date | null
    currentVersionId?: IdOrNull
    publishedVersionId?: IdOrNull
  }) =>
    isLive(row) ? (pointer === 'published' ? row.publishedVersionId : row.currentVersionId) : null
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
      binding: { schemaName: row.schemaName ?? null, boundSchema: row.boundSchema ?? null },
      live: isLive(row),
    })
  }
  return bases
}

/**
 * Whether the environment still has a default-locale document for `key`.
 *
 * The predicate every merge asks, and the reason it is not `bases.has(key)`
 * any more: the map carries soft-deleted rows for their *binding*, and a
 * deleted row is not a base. `mergedBody`'s `hasBase` is what tells "inherited
 * from `en`, go and fix it there" apart from "this environment has no `en` for
 * this key", and a deleted row is the second.
 */
export function hasLiveBase(bases: LocaleBases, key: string): boolean {
  return bases.get(key)?.live === true
}

/** The fields a row has to carry for its binding to be resolvable. */
export type BindableRow = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
}

/**
 * What each key is bound by: its *default locale's* row, both halves of it.
 *
 * The read half of "a schema binds a key, not a locale": every surface that
 * reports or enforces a binding needs this, and `effectiveSchemaOf` takes it
 * between the row's own name and the folder's default.
 *
 * **Both halves, because the key's binding is that row's *effective* schema**
 * and a row is bound five ways. This reader returned the stored `schemaName`
 * alone, so a key whose default-locale row was bound only by the stamp on it —
 * five ordinary calls away: bind a document through its folder, delete it,
 * delete the emptied folder's `_index`, save the document again — reported
 * bound for itself and unbound for every translation of it. The next
 * translation save then stored its body raw, published it raw, and the public
 * delivery API served an `onclick` and a `<script>` while the default locale
 * beside it was sanitised correctly. Returning the pair is what makes the two
 * answers one answer; `effectiveSchemaOf` reads the stamp half after the folder
 * default, never before it, so a rebind still moves translations.
 *
 * One query for a whole page, and none at all for a page that cannot need one.
 * The rows themselves say which keys are in question — a json row, in another
 * locale, naming no schema of its own — so the narrowing lives here rather
 * than in each of the four callers, and a listing of the default locale (or of
 * md pages, or of rows that all name their own) never leaves the caller's
 * existing queries behind.
 *
 * A key absent from the result has no default-locale json row to be bound by,
 * and a caller reads `NO_KEY_BINDING` for it; a key whose row says nothing at
 * either half means the same thing to `effectiveSchemaOf`, which then falls
 * through to the folder's default.
 *
 * **A soft-deleted row still binds, and this is where that is decided.** A
 * binding is a property of the KEY (§11) and the default locale's row is the
 * one place it is written down, so a filter on `deletedAt` here is what made
 * deleting that row unbind the key — silently, and only for the rows written
 * *afterwards*, since the delete stamps the ones already there. A translation
 * created next is then bound to nothing: its rich text is stored raw, published
 * raw and delivered with its `<script>` intact, while the translations beside it
 * still report the component. The row is soft-deleted precisely so the key can
 * come back, and what it was is still true of it — so the binding is read from
 * it whether or not it is there, and the stamp is the cheaper copy of a fact
 * that no longer depends on it.
 */
export async function defaultLocaleBindings(
  documents: Model<DocumentDocument>,
  scope: ContentScope,
  rows: readonly BindableRow[],
  session?: ClientSession | null,
): Promise<Map<string, KeyBinding>> {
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
  if (wanted.size === 0) return new Map<string, KeyBinding>()

  const found = await documents
    .find({
      projectId: new Types.ObjectId(scope.projectId),
      envId: new Types.ObjectId(scope.envId),
      // No `deletedAt` clause: see above. One row per (key, locale) exists at
      // most, so dropping it cannot widen the answer — only keep it.
      type: 'json',
      locale: scope.defaultLocale,
      key: { $in: [...wanted] },
    })
    .select({ key: 1, schemaName: 1, boundSchema: 1 })
    .session(session ?? null)
    .lean<{ key: string; schemaName?: string | null; boundSchema?: string | null }[]>()
    .exec()
  return new Map(
    found.map((row) => [
      row.key,
      { schemaName: row.schemaName ?? null, boundSchema: row.boundSchema ?? null },
    ]),
  )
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
  whole: WholePaths = NO_WHOLE_PATHS,
): ResolvedBody {
  if (!hasBase) return { body: content, fallbacks: null }
  const merged = deepMergeWithFallbacks(base, content, '', shared, whole)
  return { body: merged.merged, fallbacks: merged.fallbacks }
}
