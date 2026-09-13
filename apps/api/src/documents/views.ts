import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { singletonNameOf } from '../schemas/singletons'
import { INDEX_KEY } from './key.util'
import type { DocumentVersion } from './schemas/document-version.schema'

/** Whether `searchable` was decided by the document or inherited from a folder. */
export const SEARCHABLE_SOURCES = ['document', 'folder'] as const

export type SearchableSource = (typeof SEARCHABLE_SOURCES)[number]

/**
 * Where the schema in force was named.
 *
 * Four answers, because they are four different things to do something about:
 * `document` — this very row names it; `key` — the *default locale's* row
 * names it and this one inherits, which is every translation the CLI and the
 * dashboard write; `folder` — an ancestor `_index` decided it; `singleton` —
 * the key *is* the binding, because it is `_singletons/<name>` and `<name>` is
 * a singleton component (§6.6). A translator holding a translation has to be
 * told which, and `document` covering the first two would say that the row in
 * front of them names a schema it does not.
 */
export const SCHEMA_SOURCES = ['document', 'key', 'folder', 'singleton'] as const

export type SchemaSource = (typeof SCHEMA_SOURCES)[number]

/** The two halves of a schema binding, decided together because they must agree. */
export type SchemaBinding = {
  effectiveSchema: string | null
  /** `null` exactly when `effectiveSchema` is. */
  schemaSource: SchemaSource | null
}

/**
 * The schema in force for a document, and where it came from.
 *
 * The one place the rule lives, in this order of authority: a key under
 * `_singletons/<name>` *is* the instance of `<name>`, whatever the row or the
 * folder says (§6.6) — the binding is the key, which is why a `schema` on one
 * is refused rather than ignored. Otherwise the document's own name wins, the
 * *key*'s binding — the default locale's row — comes next, and a folder's
 * `defaultSchema` fills the gap. Both the management view and the delivery
 * listing item are built from it, and a second copy would let the two surfaces
 * disagree about what a body was checked against.
 *
 * The key binds whether or not `<name>` still carries `x-quillet.singleton`.
 * The flag decides how many instances there may be, not what this one is bound
 * to, and it used to decide both: turning it off left a document that had been
 * sanitised and validated against the component bound to nothing, so its next
 * ordinary save stored its rich text raw, published it and delivered it. That
 * is the invariant (§8.5) — no operation may leave a document whose stored body
 * was written under a binding without that binding — and it is why this reader
 * needs no set: `assertUnderSingletons` already words the rule the same way,
 * refusing a `schema` on such a key *unconditionally, flag or no flag, because
 * the key is the binding*, and two readers of one rule is how this branch has
 * been bitten repeatedly. Turning the flag off stays legal, as §6.6 sanctions;
 * nothing becomes unbound by it. The component itself cannot go while the key
 * is live — the delete guard counts `_singletons/<name>` as bound to `<name>`
 * with no regard for the flag either — so the name this answers always names a
 * component the environment still holds.
 *
 * `key` is taken rather than derived because only the key can say the first
 * one: the row carries no mark, and `_singletons/settings` has to report
 * `settings` on every surface that draws it.
 *
 * `defaultLocaleSchema` is what makes a binding a property of the key rather
 * than of one locale. `schema:` is sent on the save that establishes a
 * document and left off every translation of it — that is what the CLI writes
 * and what the dashboard sends — so a translation read on its own is bound to
 * nothing, and a body bound to nothing is never sanitised, validated or
 * reference-checked. Left `null` by a caller that does not know the default
 * locale's row, which is every listing: those report a binding rather than
 * enforce one.
 *
 * `schemaSource` distinguishes the four: `singleton` is the key itself,
 * `document` is this row's own name, `key` is the default locale's row,
 * `folder` is an ancestor's `defaultSchema`. The four are the four places to go
 * and change it, which is the question a reader is really asking.
 *
 * `boundSchema` is the **floor** under all four, never a fifth answer above
 * them: the component this row's stored body was written under, stamped on
 * every save, consulted only where the four say nothing. Put above them it
 * would freeze a binding in place — a key whose default-locale row was rebound
 * would keep its translations on the old component, and a translation is
 * validated as its own fields merged over the default locale's body, so the two
 * halves of one key measured against two components is a translation nobody can
 * save. Put underneath them it changes no answer that inheritance has, and
 * makes it impossible for a row that *had* a binding to end up with none —
 * which is the whole of the invariant, and the only thing the stamp is for. A
 * row supplying its own binding that way reports `document`, because the row is
 * where it is written down.
 */
export function effectiveSchemaOf(
  document: {
    key: string
    type: string
    schemaName: string | null
    /**
     * Required rather than optional, so a new reader cannot quietly leave it
     * out: two readers of one rule is how this branch has been bitten
     * repeatedly, and a caller with no stamp to hand passes `null` and says so.
     */
    boundSchema: string | null
  },
  folderDefaultSchema: string | null,
  defaultLocaleSchema: string | null = null,
): SchemaBinding {
  if (document.type === 'json') {
    const name = singletonNameOf(document.key)
    if (name !== null) return { effectiveSchema: name, schemaSource: 'singleton' }
  }
  // `?? null` rather than the stored value: a row written before this field
  // existed carries no `schemaName` at all, and a view may never serve
  // `undefined`.
  const own = document.schemaName ?? null
  const schema = own ?? defaultLocaleSchema ?? null
  const stamp = document.boundSchema ?? null
  // A folder's `defaultSchema` binds its json documents only: there is no body
  // to check in an md or text page, so one inherits nothing.
  const inherited = document.type === 'json' ? (schema ?? folderDefaultSchema) : null
  const effectiveSchema =
    inherited ?? (document.type === 'json' && !isIndexOrSchemaKey(document.key) ? stamp : null)
  return {
    effectiveSchema,
    schemaSource:
      effectiveSchema === null
        ? null
        : own !== null
          ? 'document'
          : schema !== null
            ? 'key'
            : folderDefaultSchema !== null
              ? 'folder'
              : 'document',
  }
}

/**
 * The two kinds of key that never carry an effective schema of their own.
 *
 * `effectiveSettingsFor` nulls `defaultSchema` for both (slice 2 §2.2): an
 * `_index` *is* the settings that carry the default and a schema *is* the
 * schema, so neither may report one as a binding of its own. Restated here
 * because the stamp is read below the folder default rather than through it,
 * and a rule enforced in one reader and not the other is how these two answers
 * would come to disagree.
 */
function isIndexOrSchemaKey(key: string): boolean {
  return INDEX_KEY.test(key) || key.startsWith(SCHEMAS_PREFIX)
}

/**
 * Everything a client may see of a document, and nothing else.
 *
 * `content` is present on a single read and absent from a listing — a page of
 * a hundred documents would otherwise carry a hundred bodies to render a
 * navigation tree. `version` and `contentHash` describe the *current* version:
 * the draft head, which is what the dashboard edits. `publishedVersion` is the
 * version number delivery serves, and is null while nothing is published — the
 * gap between the two is exactly what an editor's "unpublished changes" badge
 * is made of.
 */
export type DocumentView = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  /** Already resolved: never `null`, whatever the document itself stored. */
  searchable: boolean
  searchableSource: SearchableSource
  /** What the document itself names, or `null` when it inherits. */
  schema: string | null
  /** The one actually in force, folder default included. `null` for none. */
  effectiveSchema: string | null
  /** `null` exactly when `effectiveSchema` is. */
  schemaSource: SchemaSource | null
  /**
   * The value of the component's preview field in this document's current
   * body, cut to 120 characters, or `null` (§8.3).
   */
  preview: string | null
  version: number | null
  contentHash: string | null
  publishedVersion: number | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
  content?: unknown
}

/**
 * The fields of a document row a view needs, structurally.
 *
 * Structural rather than the Mongoose document type so a lean listing row and
 * a hydrated document both satisfy it — the alternative is `.toObject()` on
 * every row of a page purely to please the compiler.
 */
export type DocumentRow = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  searchable: boolean | null
  /** Named as it is stored; the view calls it `schema`. */
  schemaName: string | null
  /**
   * The component this row's stored body was written under — the floor under
   * the four inheritance routes, never a fifth above them. Optional in the
   * type, not in the rule: a row written before the field existed carries none
   * until the back-fill runs, and `effectiveSchemaOf` reads `null` for it.
   */
  boundSchema?: string | null
  /**
   * Derived on save from the body and the schema in force, and read straight
   * out. Optional in the type, not on the wire: a row written before the field
   * existed carries none at all, and the view answers `null` for it.
   */
  preview?: string | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** The parts of a document that do not live on its row. */
export type DocumentViewParts = {
  /** The draft head, or `null` for a document that has no version yet. */
  current: Pick<DocumentVersion, 'number' | 'contentHash'> | null
  /** The version delivery serves, or `null` while nothing is published. */
  published: Pick<DocumentVersion, 'number'> | null
  /** The folder's `searchable`, used only when the document inherits. */
  folderSearchable: boolean
  /** The folder's `defaultSchema`, used only when the document names none. */
  folderDefaultSchema: string | null
  /**
   * The schema the *default locale's* row names for this key, or `null`.
   *
   * A binding belongs to the key rather than to one locale
   * (`effectiveSchemaOf`), and a view that left this out would report
   * `effectiveSchema: null` for a translation every enforcing surface measures
   * against a schema — which is also what the dashboard renders its form from.
   * `null` for the default locale's own view, where the row above *is* the
   * answer.
   */
  defaultLocaleSchema: string | null
}

/**
 * Built field by field rather than by spreading the row: a spread would carry
 * `_id`, `projectId`, `envId` and anything a later migration adds straight out
 * to the client, and the leak would be silent.
 */
export function toDocumentView(row: DocumentRow, parts: DocumentViewParts): DocumentView {
  // Field by field rather than a spread: `row` is a hydrated Mongoose document
  // on every write path, and spreading one copies its internals instead of its
  // paths — `key` and `type` come back `undefined` and every binding resolves
  // to nothing.
  const binding = effectiveSchemaOf(
    {
      key: row.key,
      type: row.type,
      schemaName: row.schemaName,
      boundSchema: row.boundSchema ?? null,
    },
    parts.folderDefaultSchema,
    parts.defaultLocaleSchema,
  )

  return {
    key: row.key,
    locale: row.locale,
    type: row.type,
    title: row.title,
    order: row.order,
    tags: row.tags,
    // `??` and not `||`: an explicit `false` on the document is a decision
    // about this document, and a folder saying `true` must not overturn it.
    searchable: row.searchable ?? parts.folderSearchable,
    searchableSource: row.searchable === null ? 'folder' : 'document',
    schema: row.schemaName ?? null,
    effectiveSchema: binding.effectiveSchema,
    schemaSource: binding.schemaSource,
    // A row written before this field existed carries none, and a view may
    // never serve `undefined`.
    preview: row.preview ?? null,
    version: parts.current?.number ?? null,
    contentHash: parts.current?.contentHash ?? null,
    publishedVersion: parts.published?.number ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** The same view with the body attached, for a single read or a write. */
export function withContent(view: DocumentView, content: unknown): DocumentView {
  return { ...view, content }
}

/** One place one document points at another. */
export type ReferenceUse = {
  key: string
  locale: string
  /**
   * Dotted and root-relative, into the referrer's current body: `blocks.2`.
   * Empty when the body *is* the reference — a json document may be nothing
   * but `{ "$ref": … }`.
   */
  path: string
  /**
   * The referrer's own label (§8.3), so the "Used by" panel can name a page by
   * its headline rather than by its key alone. `null` where the referrer's
   * component names no preview field, or its body does not fill it.
   */
  preview: string | null
}

/**
 * What `GET …/references/{key}` answers.
 *
 * A wrapper rather than a bare array, as every other collection this API
 * serves: the answer will one day have to say it was truncated, and an array
 * has nowhere to put that.
 */
export type ReferencesView = { usedBy: ReferenceUse[] }

/** One entry of a document's history. Immutable, so there is nothing to hide. */
export type DocumentVersionView = {
  number: number
  contentHash: string
  message: string | null
  createdBy: string
  createdAt: Date
  publishedAt: Date | null
  unpublishedAt: Date | null
  /**
   * Present only when the request asked for bodies. A history of two hundred
   * versions of a long page is two hundred bodies to draw a list of dates, and
   * a list of dates is what a version panel opens with.
   */
  content?: unknown
}

/** As above: field by field, so no internal id can reach a response. */
export function toVersionView(version: DocumentVersion, withBody: boolean): DocumentVersionView {
  return {
    number: version.number,
    contentHash: version.contentHash,
    message: version.message,
    createdBy: version.createdBy,
    createdAt: version.createdAt,
    publishedAt: version.publishedAt,
    unpublishedAt: version.unpublishedAt,
    ...(withBody ? { content: version.content } : {}),
  }
}
