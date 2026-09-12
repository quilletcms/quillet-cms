import { NO_SINGLETONS, singletonNameOf } from '../schemas/singletons'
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
 * `_singletons/` whose name is still a singleton component *is* that
 * component's instance, whatever the row or the folder says (§6.6) — the
 * binding is the key, which is why a `schema` on one is refused rather than
 * ignored. Otherwise the document's own name wins, the *key*'s binding — the
 * default locale's row — comes next, and a folder's `defaultSchema` fills the
 * gap. Both the management view and the delivery listing item are built from
 * it, and a second copy would let the two surfaces disagree about what a body
 * was checked against.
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
 */
export function effectiveSchemaOf(
  document: { key: string; type: string; schemaName: string | null },
  folderDefaultSchema: string | null,
  defaultLocaleSchema: string | null = null,
  /**
   * The names that are singleton components right now.
   *
   * A set rather than a lookup, because every caller resolves a page of rows at
   * once and already reads the environment's schemas for the folder settings.
   * Left out — which is every caller that cannot be looking at a `_singletons/`
   * key — the implicit binding is simply not applied, and the three other
   * answers are unchanged. Which is also what §6.6 asks for when the flag goes
   * off: the singleton stays where it is, a legal instance at a reserved key,
   * bound to nothing.
   */
  singletons: ReadonlySet<string> = NO_SINGLETONS,
): SchemaBinding {
  if (document.type === 'json') {
    const name = singletonNameOf(document.key)
    if (name !== null && singletons.has(name)) {
      return { effectiveSchema: name, schemaSource: 'singleton' }
    }
  }
  // `?? null` rather than the stored value: a row written before this field
  // existed carries no `schemaName` at all, and a view may never serve
  // `undefined`.
  const own = document.schemaName ?? null
  const schema = own ?? defaultLocaleSchema ?? null
  // A folder's `defaultSchema` binds its json documents only: there is no body
  // to check in an md or text page, so one inherits nothing.
  const effectiveSchema = document.type === 'json' ? (schema ?? folderDefaultSchema) : null
  return {
    effectiveSchema,
    schemaSource:
      effectiveSchema === null
        ? null
        : own !== null
          ? 'document'
          : schema !== null
            ? 'key'
            : 'folder',
  }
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
  /**
   * The environment's singleton component names, for a view that could be
   * drawing a `_singletons/` key.
   *
   * Optional because it costs a read of the environment's schema bodies and
   * only a key under the reserved folder can be answered differently by it
   * (§6.6): every caller reads it exactly when the page it is building holds
   * one, which is never on the overwhelming majority of them.
   */
  singletons?: ReadonlySet<string>
}

/**
 * Built field by field rather than by spreading the row: a spread would carry
 * `_id`, `projectId`, `envId` and anything a later migration adds straight out
 * to the client, and the leak would be silent.
 */
export function toDocumentView(row: DocumentRow, parts: DocumentViewParts): DocumentView {
  const binding = effectiveSchemaOf(
    row,
    parts.folderDefaultSchema,
    parts.defaultLocaleSchema,
    parts.singletons,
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
