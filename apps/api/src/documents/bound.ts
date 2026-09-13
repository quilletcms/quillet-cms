import { type ClientSession, type Model, type QueryFilter, type Types } from 'mongoose'
import { forEachSchemaNode } from '../schemas/schema-walk'
import { referenceNameOf } from '../schemas/references'
import { NO_SINGLETONS, singletonKeyOf, singletonNameOf } from '../schemas/singletons'
import type { SchemasService } from '../schemas/schemas.service'
import { defaultLocaleSchemas } from './bases'
import { scopeOf, type ContentContext, type ContentScope } from './context'
import { INDEX_KEY } from './key.util'
import type { FoldersService } from './folders.service'
import type { DocumentDocument } from './schemas/document.schema'
import { effectiveSchemaOf } from './views'

/** What the scan needs: the rows, the folder tree, and the singleton names. */
export type BoundDeps = {
  documents: Model<DocumentDocument>
  folders: FoldersService
  schemas: SchemasService
}

/** One scanned row, with the schema actually in force for it. */
export type BoundRow = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
  preview?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
  effectiveSchema: string | null
}

/**
 * How many json documents the scan behind the *listing* may read.
 *
 * A folder-inherited binding cannot be expressed as one query — `defaultSchema`
 * lives in an `_index` body and the nearest ancestor that names one wins — so
 * the listing's and the validate action's "what uses this component" answer is
 * a scan that resolves each key's folder settings and keeps what matches. This
 * bounds what one of them costs; it is four times the number of documents a
 * report could ever name.
 *
 * Reports only. No *decision* rests on it any more: the refusals — the
 * singleton flag's instance count and the component delete guard — ask
 * `countBoundTo` instead, which counts database-side and exactly. A count that
 * stops at two thousand reported zero past the bound and said yes, which is
 * two live instances of a singleton in four ordinary calls with no race at all.
 */
export const MAX_SCANNED = 2000

/**
 * The environment's json documents in key order, each with the schema in force
 * for it — optionally narrowed to a set of schema names.
 *
 * One implementation for four callers: the component listing's counts, the
 * validate action's row set, the singleton's "instances elsewhere" count and
 * the delete guard's inherited half. The alternative to sharing it is four
 * answers to "does an inherited binding count" that drift the first time any
 * of them is touched.
 *
 * `session` is the caller's where there is one: the delete guard runs inside
 * the transaction that is about to remove the dependants, and the edits above
 * it in the same push are what it has to be looking at.
 */
export async function boundTo(
  deps: BoundDeps,
  session: ClientSession | null,
  ctx: ContentContext,
  names?: string[],
): Promise<BoundRow[]> {
  const rows = await deps.documents
    .find({
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
      // Only a json document has a body a schema could describe.
      type: 'json',
    })
    .sort({ key: 1, locale: 1 })
    .limit(MAX_SCANNED)
    .select({
      key: 1,
      locale: 1,
      type: 1,
      schemaName: 1,
      preview: 1,
      currentVersionId: 1,
      publishedVersionId: 1,
    })
    .session(session)
    .lean<Omit<BoundRow, 'effectiveSchema'>[]>()
    .exec()

  // The *current* folder settings whichever mode the caller is in, exactly as
  // publishing reads them (api R11): `effectiveSchema` is what the dashboard
  // shows beside a document and what its last save was measured against.
  const [settings, singletons] = await Promise.all([
    deps.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
      'current',
      session ?? undefined,
    ),
    // Through the same predicate every other reader uses: an environment with
    // no `_singletons/` key among these rows cannot be answered differently by
    // the set, and this scan runs behind the components listing and "validate
    // all" — two queries each, on every call, for nothing.
    singletonsFor(
      deps.schemas,
      scopeOf(ctx),
      rows.map((row) => row.key),
      { session },
    ),
  ])

  // The binding is the key's rather than one locale's: a translation saved
  // without a `schema:` of its own is bound by the default locale's row, so
  // this scan has to find it there too or it would report a document as bound
  // to nothing that a save measures against the schema. The rows are already
  // here — every locale of every json key, in key order — so it costs no query.
  const boundByKey = new Map(
    rows
      .filter((row) => row.locale === ctx.project.defaultLocale)
      .map((row) => [row.key, row.schemaName ?? null]),
  )

  // The keys whose default-locale row the scan did not meet: soft-deleted, so
  // outside it by filter, or past `MAX_SCANNED`. Such a row still binds its key
  // (`defaultLocaleSchemas`), and without this the listing would report a
  // translation as bound to nothing while its next save is measured against the
  // component — the two readers of one rule disagreeing about the same row.
  // `defaultLocaleSchemas` narrows to the rows that could need it and issues no
  // query at all when none does, which is every ordinary environment.
  const elsewhere = await defaultLocaleSchemas(
    deps.documents,
    scopeOf(ctx),
    rows.filter((row) => !boundByKey.has(row.key)),
    session,
  )

  const bound = rows.map((row) => ({
    ...row,
    effectiveSchema: effectiveSchemaOf(
      { key: row.key, type: row.type, schemaName: row.schemaName ?? null },
      settings.get(row.key)?.defaultSchema ?? null,
      boundByKey.get(row.key) ?? elsewhere.get(row.key) ?? null,
      singletons,
    ).effectiveSchema,
  }))
  return names === undefined
    ? bound
    : bound.filter((row) => row.effectiveSchema !== null && names.includes(row.effectiveSchema))
}

/** One document a component is in force for: what a refusal names it by. */
export type BoundReferrer = { key: string; locale: string }

/** An exact count of what a component binds, and a few of them by name. */
export type BoundCount = { count: number; examples: BoundReferrer[] }

/** Everything a caller may narrow an exact count with. */
export type CountOptions = {
  /** Keys the question is not about — a component's own singleton key. */
  exclude?: readonly string[]
  /** Rows the same call is about to delete, which are not a reason to refuse. */
  going?: readonly BoundReferrer[]
  /** Whether `_singletons/<name>` itself counts as bound to `<name>`. */
  singletonKey?: boolean
  /**
   * Count only the rows *this folder's own* `defaultSchema` binds, rather than
   * every row bound to the names by any route.
   *
   * What `boundByFolder` asks with, and the only narrowing that changes which
   * clauses are written: a row bound by its own `schema`, by its key or by a
   * deeper folder is not bound by this one, so removing this folder's default
   * leaves it exactly where it was.
   */
  folder?: string
  /** How many rows to name. `0` asks for the count alone. */
  examples?: number
}

/** `key` starts with this folder prefix. `''` is the project root. */
function under(prefix: string): RegExp {
  return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
}

/**
 * How many live json documents these components are in force for — exactly,
 * counted by the database, with the first few named.
 *
 * The scan `boundTo` makes is a *report*: it stops at `MAX_SCANNED` rows and
 * every answer past that is missing. A refusal decided from it says yes where
 * it meant no — turn the singleton flag on with an instance at a later-sorting
 * key and there are two live instances of a singleton, with no race at all —
 * so the two refusals ask this instead, and a decision never rests on a
 * bounded read again.
 *
 * Exact means writing out the four ways a row is bound, as `effectiveSchemaOf`
 * resolves them, and letting one `$or` decide: the row's own `schemaName`; the
 * reserved `_singletons/<name>` key; the key's binding, which is the default
 * locale's row; and the folder's `defaultSchema`, which is the deepest
 * ancestor `_index` that names one. `$or` is also what keeps the count honest —
 * a row reachable two ways is one document.
 *
 * The two reads above the count are over *folders* and over *bound keys*, both
 * of which are the shape of the content tree rather than of the content, and
 * the folder half is skipped whole when no folder names any of these names —
 * which is every ordinary environment.
 */
export async function countBoundTo(
  deps: BoundDeps,
  session: ClientSession | null,
  ctx: ContentContext,
  names: string[],
  options: CountOptions = {},
): Promise<BoundCount> {
  if (names.length === 0) return { count: 0, examples: [] }
  const defaultLocale = ctx.project.defaultLocale
  // The two reads that ask where a *binding* is written, rather than which rows
  // are bound, leave `deletedAt` out: see `namedKeys` below.
  const bindingScope = {
    projectId: ctx.project._id,
    envId: ctx.environment._id,
    // Only a json document has a body a schema could describe.
    type: 'json',
  }
  const scope = { ...bindingScope, deletedAt: null }

  // Narrowed to one folder's own default, the first three routes are the ones
  // that say this folder is *not* what binds the row — so the question is the
  // folder clause alone.
  const only = options.folder

  // The row says so itself.
  const clauses: QueryFilter<DocumentDocument>[] = []
  if (only === undefined) clauses.push({ schemaName: { $in: names } })

  // The reserved key says so: `_singletons/<name>` is the one instance of
  // `<name>` whatever its row carries (§6.6).
  if (only === undefined && options.singletonKey) {
    clauses.push({ key: { $in: names.map(singletonKeyOf) } })
  }

  // The *key* says so: a translation that names nothing of its own is bound by
  // the default locale's row. Those keys are the ones the first clause already
  // found in the default locale, so this asks the database for them by name.
  //
  // `bindingScope`, not `scope`: a soft-deleted default-locale row goes on
  // binding its key (`defaultLocaleSchemas`), so its live translations are
  // still instances of the component and still a reason to refuse a delete.
  // The rows *counted* are live either way — this only decides which of them
  // are bound.
  const namedKeys =
    only === undefined
      ? await deps.documents
          .distinct('key', { ...bindingScope, locale: defaultLocale, schemaName: { $in: names } })
          .session(session)
          .exec()
      : []
  if (namedKeys.length > 0) {
    clauses.push({ key: { $in: namedKeys }, locale: { $ne: defaultLocale }, schemaName: null })
  }

  // The folder says so. `defaultSchema` lives in an `_index` body, so the
  // folders come back as prefixes and the query is written in terms of them:
  // under a folder that names one of these, and not under a deeper folder that
  // names anything — the deepest ancestor to name a default is the one that
  // wins, exactly as `effectiveSettingsFor` resolves it.
  const byFolder = await deps.folders.defaultSchemasByFolder(
    ctx.project._id,
    ctx.environment._id,
    defaultLocale,
    session,
  )
  const naming = [...byFolder]
    .filter(([folder, name]) => names.includes(name) && (only === undefined || folder === only))
    .map(([folder]) => folder)
  if (naming.length > 0) {
    const folders = [...byFolder.keys()]
    const inherits = naming.map((folder) => ({
      $and: [
        { key: under(folder) },
        ...folders
          .filter((other) => other.length > folder.length && other.startsWith(folder))
          .map((other) => ({ key: { $not: under(other) } })),
      ],
    }))
    // And nothing nearer already binds the key: a row that names its own
    // schema is the first clause's, and a translation whose default-locale row
    // names one is the third's — either way the folder is not what binds it.
    const keyBound = await deps.documents
      .distinct('key', {
        ...bindingScope,
        locale: defaultLocale,
        schemaName: { $ne: null },
        $or: inherits,
      })
      .session(session)
      .exec()
    clauses.push({
      $and: [
        { schemaName: null },
        // An `_index` *is* the settings that carry the default, and the
        // reserved folders bind by their key or by nothing: the three keys
        // `effectiveSettingsFor` nulls `defaultSchema` for.
        { key: { $not: INDEX_KEY } },
        { key: { $not: /^_schemas\// } },
        { key: { $not: /^_singletons\// } },
        ...(keyBound.length > 0 ? [{ key: { $nin: keyBound } }] : []),
        { $or: inherits },
      ],
    })
  }

  // Narrowed to a folder that turns out to name none of these components, no
  // clause was written at all — and `$or: []` is not a filter Mongo accepts.
  if (clauses.length === 0) return { count: 0, examples: [] }

  const filter: QueryFilter<DocumentDocument> = {
    ...scope,
    ...(options.exclude?.length ? { key: { $nin: [...options.exclude] } } : {}),
    ...(options.going?.length
      ? { $nor: options.going.map((row) => ({ key: row.key, locale: row.locale })) }
      : {}),
    $or: clauses,
  }

  const count = await deps.documents.countDocuments(filter).session(session).exec()
  const wanted = options.examples ?? 0
  if (count === 0 || wanted === 0) return { count, examples: [] }
  const examples = await deps.documents
    .find(filter)
    .select({ key: 1, locale: 1 })
    .sort({ key: 1, locale: 1 })
    .limit(wanted)
    .session(session)
    .lean<BoundReferrer[]>()
    .exec()
  return { count, examples: examples.map((row) => ({ key: row.key, locale: row.locale })) }
}

/**
 * The live documents a folder's own `defaultSchema` is what binds — which is
 * to say the documents deleting that folder's `_index` would leave bound to
 * nothing.
 *
 * **The invariant**: no operation may leave a document whose stored body was
 * written under a binding without that binding. A bound body is sanitised on
 * the way in and again at publish; an unbound one is stored exactly as it was
 * sent and delivered the same way. So taking a binding away from a document
 * that already has one is how a `<script>` reaches the public API, and it is
 * refused wherever it can happen: here for a folder's `_index`, and in
 * `DocumentsService.assertStaysBound` for a save that would clear a row's own
 * `schema`.
 *
 * Refusal rather than rebinding, because a folder can bind unboundedly many
 * documents while a refusal is bounded and predictable — the caller deletes the
 * documents, or binds them directly, and then the folder goes.
 *
 * Through `countBoundTo`, so the refusal that stops a folder's `_index` going
 * and the refusal that stops the *component* going are the same reader asking
 * the same question two ways round. Two readers of one rule is how this branch
 * has been bitten five times.
 *
 * Answers nothing for a folder whose `_index` names no default, for the two
 * reserved folders — where a `defaultSchema` is inert (`folderDefaultsApplyTo`)
 * — and for a folder whose default names a component nothing inherits.
 */
export async function boundByFolder(
  deps: BoundDeps,
  session: ClientSession | null,
  ctx: ContentContext,
  folder: string,
  options: Pick<CountOptions, 'going' | 'examples'> = {},
): Promise<BoundCount> {
  const byFolder = await deps.folders.defaultSchemasByFolder(
    ctx.project._id,
    ctx.environment._id,
    ctx.project.defaultLocale,
    session,
  )
  const name = byFolder.get(folder)
  if (name === undefined) return { count: 0, examples: [] }
  return countBoundTo(deps, session, ctx, [name], { ...options, folder })
}

/**
 * The environment's singleton component names, but only where one of `keys`
 * could be answered by them.
 *
 * Every surface that draws a binding needs the set (§6.6) and none of them
 * needs a read for it: only a key under `_singletons/` is bound by its key, so
 * a page of ordinary content, a single read of one, a publish of one and a
 * delivery listing of one all skip the two queries entirely. The one place the
 * predicate lives, because the alternative is six call sites each deciding for
 * themselves when the binding may be left unresolved.
 */
export async function singletonsFor(
  schemas: Pick<SchemasService, 'singletonsIn'>,
  scope: ContentScope,
  keys: string[],
  options: { session?: ClientSession | null } = {},
): Promise<ReadonlySet<string>> {
  if (!keys.some((key) => singletonNameOf(key) !== null)) return NO_SINGLETONS
  return schemas.singletonsIn(scope, { session: options.session })
}

/**
 * Whether any `x-quillet.ref` in this schema names one of `names`.
 *
 * Here rather than beside the delete guard because it is the schema-to-schema
 * half of the same question `boundTo` answers for documents: `embedGraphOf`
 * covers the bare `$ref`s and this covers the pointers, and the guard needs
 * both to say whether anything is bound to a component.
 */
export function referencesAnyOf(body: Record<string, unknown>, names: string[]): boolean {
  let found = false
  forEachSchemaNode(body, (node) => {
    const target = referenceNameOf(node)
    if (target !== null && names.includes(target)) found = true
  })
  return found
}
