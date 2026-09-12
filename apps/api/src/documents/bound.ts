import type { ClientSession, Model, Types } from 'mongoose'
import { forEachSchemaNode } from '../schemas/schema-walk'
import { referenceNameOf } from '../schemas/references'
import { NO_SINGLETONS, singletonNameOf } from '../schemas/singletons'
import type { SchemasService } from '../schemas/schemas.service'
import { scopeOf, type ContentContext, type ContentScope } from './context'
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
 * How many json documents the scan behind the listing and the guards may read.
 *
 * A folder-inherited binding cannot be expressed as a query — `defaultSchema`
 * lives in an `_index` body and the nearest ancestor that names one wins — so
 * the inherited half of every "what uses this component" answer is a scan that
 * resolves each key's folder settings and keeps what matches. This bounds what
 * one of them costs; it is four times the number of documents a report could
 * ever name.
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

  const bound = rows.map((row) => ({
    ...row,
    effectiveSchema: effectiveSchemaOf(
      { key: row.key, type: row.type, schemaName: row.schemaName ?? null },
      settings.get(row.key)?.defaultSchema ?? null,
      boundByKey.get(row.key) ?? null,
      singletons,
    ).effectiveSchema,
  }))
  return names === undefined
    ? bound
    : bound.filter((row) => row.effectiveSchema !== null && names.includes(row.effectiveSchema))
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
