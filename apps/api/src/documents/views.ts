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
 * What a **key** is bound by: both halves of its default-locale row.
 *
 * A binding is a property of the key (§11) and the default locale's row is the
 * one place it is written down — so what binds the key is that row's *effective*
 * schema, not the `schemaName` it happens to store. A row is bound five ways and
 * only one of them is `schemaName`; reading that half alone is what made a key
 * whose default-locale row was bound **only by its stamp** report bound for
 * itself and unbound for every translation of it. One key, two answers, and the
 * second one is a body stored raw, published raw and delivered with its
 * `<script>` intact while the row beside it is sanitised correctly.
 *
 * A pair rather than two parameters, so a reader cannot pass the half it knows
 * about and silently leave out the half it does not: that is the shape of every
 * defect this branch has had.
 */
export type KeyBinding = {
  /** The default locale's row's own `schema`. */
  schemaName: string | null
  /** The component that row's stored body was written under. */
  boundSchema: string | null
}

/**
 * A key with no default-locale row to be bound by, said out loud.
 *
 * What a caller passes when it is resolving the default locale's own row —
 * where the row in hand *is* the key's binding and reading it twice would only
 * mislabel its `schemaSource` — and what a listing passes for a key whose
 * default-locale row it did not find.
 */
export const NO_KEY_BINDING: KeyBinding = { schemaName: null, boundSchema: null }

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
 * `key` — the default locale's row — is what makes a binding a property of the
 * key rather than of one locale. `schema:` is sent on the save that establishes
 * a document and left off every translation of it — that is what the CLI writes
 * and what the dashboard sends — so a translation read on its own is bound to
 * nothing, and a body bound to nothing is never sanitised, validated or
 * reference-checked. `NO_KEY_BINDING` is what the default locale's own row
 * passes, where the row in hand is already the answer.
 *
 * **Both halves of that row**, because what binds the key is the row's
 * *effective* schema and the row is bound five ways. Reading only its
 * `schemaName` left every translation of a key whose default-locale row was
 * bound by its stamp alone bound to nothing — stored raw, published raw,
 * delivered with its `<script>` — while the row beside it reported the
 * component and was sanitised correctly. That is the eighth route of one shape
 * on this branch: one rule with two readers, and only one of them taught.
 *
 * `schemaSource` distinguishes the four: `singleton` is the key itself,
 * `document` is this row's own name, `key` is the default locale's row,
 * `folder` is an ancestor's `defaultSchema`. The four are the four places to go
 * and change it, which is the question a reader is really asking.
 *
 * The two stamps are the **floor** under all four, never a fifth answer above
 * them: the component a stored body was written under, recorded on every save,
 * consulted only where the four say nothing. Put above them either one would
 * freeze a binding in place — a key whose default-locale row was rebound would
 * keep its translations on the old component, and a translation is validated as
 * its own fields merged over the default locale's body, so the two halves of one
 * key measured against two components is a translation nobody can save. Put
 * underneath them they change no answer that inheritance has, and make it
 * impossible for a row that *had* a binding to end up with none — which is the
 * whole of the invariant, and the only thing a stamp is for. **The key's stamp
 * is read before the row's own**, for the same reason `key` sits above
 * `document` nowhere else: the two locales of a key have to be measured against
 * one component, and the key's is the one both of them can see. A row supplying
 * its own binding that way reports `document`, because the row is where it is
 * written down; the key's reports `key`, for the same reason.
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
  /**
   * Required, and a pair, for the same reason `boundSchema` above is: a caller
   * that knows the default locale's row has to hand over all of what that row
   * says, and one that does not passes `NO_KEY_BINDING` and says so.
   */
  key: KeyBinding,
): SchemaBinding {
  if (document.type === 'json') {
    const name = singletonNameOf(document.key)
    if (name !== null) return { effectiveSchema: name, schemaSource: 'singleton' }
  }
  // `?? null` rather than the stored value: a row written before this field
  // existed carries no `schemaName` at all, and a view may never serve
  // `undefined`.
  const own = document.schemaName ?? null
  const schema = own ?? key.schemaName ?? null
  // A folder's `defaultSchema` binds its json documents only: there is no body
  // to check in an md or text page, so one inherits nothing.
  const inherited = document.type === 'json' ? (schema ?? folderDefaultSchema) : null
  // Neither stamp is read for the two keys that never carry a binding of their
  // own, and neither is read at all for a document with no body to check.
  const stampable = document.type === 'json' && !isIndexOrSchemaKey(document.key)
  const keyStamp = stampable ? (key.boundSchema ?? null) : null
  const ownStamp = stampable ? (document.boundSchema ?? null) : null
  const effectiveSchema = inherited ?? keyStamp ?? ownStamp
  return {
    effectiveSchema,
    schemaSource:
      effectiveSchema === null
        ? null
        : own !== null
          ? 'document'
          : schema !== null
            ? 'key'
            : // `inherited` rather than `folderDefaultSchema`: the folder is
              // what supplied the answer exactly when it survived the two
              // narrowings above, which is what `inherited` being non-null says.
              inherited !== null
              ? 'folder'
              : keyStamp !== null
                ? 'key'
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
   * What the *default locale's* row binds this key to, both halves of it.
   *
   * A binding belongs to the key rather than to one locale
   * (`effectiveSchemaOf`), and a view that left this out would report
   * `effectiveSchema: null` for a translation every enforcing surface measures
   * against a schema — which is also what the dashboard renders its form from.
   * `NO_KEY_BINDING` for the default locale's own view, where the row above
   * *is* the answer.
   */
  keyBinding: KeyBinding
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
    parts.keyBinding,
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

/** One live document a publish would change, by identity. */
export type AffectedDocument = { key: string; locale: string }

/**
 * One reason a publish would be refused, as something a dialog can act on.
 *
 * The same refusal `problems` carries, taken apart: the field it is about, the
 * sentence, and — when the problem is another document rather than this body —
 * the key that document is under, so the person can open it instead of reading
 * it out of the message.
 */
export type PublishBlocker = { path: string; message: string; target: string | null }

/** `PublishImpactView`: what publishing one document would do, before it is done. */
export type PublishImpactView = {
  key: string
  locale: string
  /** The version that would go live. */
  version: number
  status: 'published' | 'unchanged'
  /**
   * Live documents whose published body inlines this key, within
   * `REFERRER_HOPS`; sorted by key then locale.
   */
  affects: AffectedDocument[]
  /** Present, and `true`, when more than `affectsLimit` were found at some hop. */
  affectsTruncated?: true
  /** How many affected documents one level of the walk reports at most. */
  affectsLimit: number
  /** How many levels of references the walk follows. */
  affectsDepth: number
  /**
   * Locales that will be served this version because they have no live
   * translation of their own.
   */
  fallbackLocales: string[]
  /**
   * Why the publish would be refused, keyed as the publish would key it minus
   * the entry prefix; empty when it would go through.
   */
  problems: Record<string, string>
  /** The same refusals, one per entry, with the document each is about. */
  blockers: PublishBlocker[]
}

/**
 * Why a translation needs looking at again, most fundamental first.
 *
 * Five answers rather than a boolean, because they are five different things
 * to do about it: `never` — nobody has looked; `source-changed` — the source
 * has a new version since; `translation-changed` — this translation was edited
 * after it was reviewed, so the review was of something else; `source-removed`
 * — there is no source to be measured against any more; `source-locale-changed`
 * — the project's default locale moved, so the record names a source that is
 * no longer the source.
 */
export const REVIEW_REASONS = [
  'never',
  'source-changed',
  'translation-changed',
  'source-removed',
  'source-locale-changed',
] as const

export type ReviewReason = (typeof REVIEW_REASONS)[number]

/**
 * `ReviewStatus`: whether a translation still reflects the source it was
 * reviewed against.
 *
 * A second fact beside completeness, not a refinement of it: a `translated`
 * entry can need review, and a `partial` one can have been reviewed. Both
 * halves are measured on drafts, which is what the editor edits.
 */
export type ReviewStatus = {
  needed: boolean
  /** `null` exactly when `needed` is false. */
  reason: ReviewReason | null
  /** What the review named, or null when there has never been one. */
  reviewedSourceVersion: number | null
  reviewedVersion: number | null
  reviewedBy: string | null
  reviewedAt: Date | null
  /** The source's current version, so a screen can say "v3 → v5". */
  sourceVersion: number | null
}

/** `TranslationStatus`: how complete one locale of a key is, measured on the draft. */
export type TranslationStatus = {
  locale: string
  /** `source` for the default locale; `missing` no row; `partial` inherits something; `translated` inherits nothing. */
  state: 'source' | 'missing' | 'partial' | 'translated'
  /** Dotted paths inherited from the default locale; empty unless `partial`. Shared paths are never listed. */
  fallbacks: string[]
  version: number | null
  publishedVersion: number | null
  /** `null` for the default locale and for a locale with no row: neither is reviewed. */
  review: ReviewStatus | null
}

/**
 * The four kinds of unfinished work the queue answers about.
 *
 * Four views rather than one list with flags: an editor sits down to do one of
 * these at a time — publish what is ready, start the translations nobody has,
 * finish the half-done ones, re-read what the source has overtaken — and a
 * single list ordered by nothing in particular is the thing the content index
 * already was.
 */
export const WORK_QUEUE_VIEWS = ['unpublished', 'missing', 'partial', 'needs-review'] as const

export type WorkQueueView = (typeof WORK_QUEUE_VIEWS)[number]

/**
 * `WorkQueueItem`: one locale of one key that needs doing something about.
 *
 * Completeness, review and publication travel together on every row because
 * they are separate facts about it: a translated entry can need review and
 * still have unpublished edits, and a list that collapsed them into one word
 * would send an editor to the wrong screen.
 */
export type WorkQueueItem = {
  key: string
  /** The row's locale — for `missing`, the locale that has no row. */
  locale: string
  /** From the row; for `missing`, from the key's default-locale row. */
  title: string | null
  type: string
  /** The component in force for the key: the queue's "content type" filter. */
  effectiveSchema: string | null
  version: number | null
  publishedVersion: number | null
  /** `null` for `missing`: there is no row to have been touched. */
  updatedAt: Date | null
  state: TranslationStatus['state']
  fallbacks: string[]
  review: ReviewStatus | null
}

/** `WorkQueuePage`: one page of the queue, and where the scan stopped. */
export type WorkQueuePage = {
  view: WorkQueueView
  items: WorkQueueItem[]
  /**
   * Where the *scan* stopped, not where the matches did — `null` when nothing
   * is left. A view that matches almost nothing still ends.
   */
  nextCursor: string | null
  /** How many distinct keys this request looked at. */
  scanned: number
}

/** `TranslationsView`: every project locale of one key, in the project's order. */
export type TranslationsView = {
  key: string
  defaultLocale: string
  locales: TranslationStatus[]
}

/**
 * What one locale of a lake's copy is, as the lake page draws it (§7).
 *
 * Published-side, unlike `TranslationStatus`: the question is what a site
 * reading the lake gets in this locale, so `draft` and `inherited` are about
 * which published version delivery would fall back to, not about completeness.
 */
export const LAKE_FIELD_STATES = ['published', 'draft', 'inherited', 'missing'] as const

export type LakeFieldState = (typeof LAKE_FIELD_STATES)[number]

/** `LakeFieldLocale`: one locale of one field. */
export type LakeFieldLocale = {
  state: LakeFieldState
  /** What delivery would serve, cut to 120; absent for json, and wherever delivery answers null. */
  preview?: string
}

/** `LakeFieldView`: one field of a lake, and its copy in every project locale. */
export type LakeFieldView = {
  /**
   * The field's path: 1 to 8 segments of `[A-Za-z0-9_-]` joined by `.`, at most
   * 256 characters, no segment `__proto__`. A copy, never a group of other paths.
   */
  name: string
  key: string
  /** Any live row of the copy, in any locale. */
  exists: boolean
  /** From the default locale's row, otherwise the first; `null` when the copy does not exist. */
  type: 'json' | 'md' | 'text' | null
  title: string | null
  /** Every project locale when the copy exists; `{}` when it does not. */
  locales: Record<string, LakeFieldLocale>
}

/** `LakeFieldsView`: the lake's current version, its fields in stored order. */
export type LakeFieldsView = {
  name: string
  version: number
  publishedVersion: number | null
  fields: LakeFieldView[]
}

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
   * `origin` without the ids (§3.3) — what the history list draws.
   *
   * The ids stay off the wire for the reason every other view keeps them off:
   * an environment id is an internal handle, and the key is the thing a person
   * recognises. `kind` travels too, because §9.9 asks the history to say
   * "Promoted from staging (v7)" for one and "Cloned from main (v3)" for the
   * other, and nothing else on the view can tell them apart.
   */
  promotedFrom: { env: string; version: number; kind: 'promote' | 'clone' } | null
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
    promotedFrom: version.origin
      ? {
          env: version.origin.fromEnvKey,
          version: version.origin.fromVersion,
          kind: version.origin.kind,
        }
      : null,
    ...(withBody ? { content: version.content } : {}),
  }
}
