import { z } from 'zod'
import { content, isoDateTime, nullableIsoDateTime } from '../openapi/wire'
import { DOCUMENT_TYPES } from './folder-settings'
import { PUBLISH_STATUSES } from './publishing.service'
import { TRANSLATION_STATES } from './translations.service'
import {
  LAKE_FIELD_STATES,
  REVIEW_REASONS,
  SCHEMA_SOURCES,
  SEARCHABLE_SOURCES,
  WORK_QUEUE_VIEWS,
} from './views'

/**
 * `DocumentView`, as it arrives on the wire.
 *
 * `content` is optional because it is: a single read and a write carry the
 * body, and a listing deliberately does not — a page of a hundred documents
 * would otherwise carry a hundred bodies to draw a navigation tree.
 */
export const documentViewSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    type: z.enum(DOCUMENT_TYPES),
    title: z.string().nullable(),
    order: z.number(),
    tags: z.array(z.string()),
    /** Already resolved against the folder: never null, whatever was stored. */
    searchable: z.boolean(),
    searchableSource: z.enum(SEARCHABLE_SOURCES),
    /** What *this row* names; null when the binding comes from somewhere else. */
    schema: z.string().nullable(),
    /**
     * The one actually in force: the component this key is the instance of —
     * `_singletons/<name>` is bound to `<name>` by its key, flag or no flag —
     * else this row's name, else the default locale's row for the key, else the
     * folder's `defaultSchema`. Null for md and text.
     */
    effectiveSchema: z.string().nullable(),
    /**
     * Null exactly when `effectiveSchema` is; otherwise where the name came
     * from — this row, the key's default-locale row, a folder, or the key
     * itself where it is a singleton's.
     */
    schemaSource: z.enum(SCHEMA_SOURCES).nullable(),
    preview: z
      .string()
      .nullable()
      .meta({
        description:
          'The value of the component’s preview field in this document’s current body, ' +
          'cut to 120 characters, or `null`. The dashboard labels an instance ' +
          '`preview ?? title ?? key`.',
      }),
    /** The draft head — what the dashboard edits — or null before the first write. */
    version: z.number().nullable(),
    contentHash: z.string().nullable(),
    /** What delivery serves; null while nothing is published. */
    publishedVersion: z.number().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
    content: content.optional(),
  })
  .meta({
    description:
      'One document in one locale, as the management API sees it. `effectiveSchema` is ' +
      'the binding of the *key*: this row’s `schema` where it names one, otherwise the ' +
      'default locale’s row for the key, otherwise the folder’s `defaultSchema` — which ' +
      'is what the body was measured against, so it is what a form should be drawn from. ' +
      '`schemaSource` says which of the four it was: `document` for this row’s own ' +
      '`schema`, `key` for the default locale’s row, `folder` for an ancestor ' +
      '`_index`’s `defaultSchema`, and `singleton` for a key under `_singletons/`, ' +
      'which *is* its component’s instance and outranks all three — whether or not that ' +
      'component still carries `x-quillet.singleton`, since the key is the binding and ' +
      'the flag decides how many instances there may be. A translation ' +
      'written without `schema:` reads as `key`, so a translator is told the binding ' +
      'lives on another row rather than on the one in front of them. Under all four ' +
      'sits the component a stored body was written under, recorded on the row on every ' +
      'save and read only where all four say nothing, so a document that had a binding ' +
      'can never end up with none: the default locale’s row is read that way too, which ' +
      'is what keeps a key bound for its translations as well as for itself, and such ' +
      'an answer reads as `key` on a translation and `document` on the row itself.',
  })

/** `DocumentPage`: one page of a listing, and where to resume. */
export const documentPageSchema = z
  .strictObject({
    items: z.array(documentViewSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of documents, newest cursor last.' })

/** `DocumentVersionView`: one entry of a document's history. */
export const documentVersionViewSchema = z
  .strictObject({
    number: z.number(),
    contentHash: z.string(),
    message: z.string().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    publishedAt: nullableIsoDateTime,
    unpublishedAt: nullableIsoDateTime,
    /** Where this version was copied from, or `null` for one a save wrote. */
    promotedFrom: z
      .strictObject({ env: z.string(), version: z.number(), kind: z.enum(['promote', 'clone']) })
      .nullable()
      .meta({ description: 'The environment, version and kind this was promoted or cloned from.' }),
    /** Present only when the request asked for it with `bodies=1`. */
    content: content.optional(),
  })
  .meta({ description: 'One immutable version of a document.' })

/** `VersionPage`: one page of a document's history, and where to resume. */
export const versionPageSchema = z
  .strictObject({
    items: z.array(documentVersionViewSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of a document history, newest first.' })

/** `ReferenceUse`: one place a document is pointed at from. */
export const referenceUseSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /**
     * Dotted, root-relative, into the referrer's current body. Empty when the
     * body *is* the reference — a json document may be nothing else.
     */
    path: z.string(),
    preview: z
      .string()
      .nullable()
      .meta({
        description:
          'The value of the component’s preview field in the *referrer’s* current body, ' +
          'cut to 120 characters, or `null`. The dashboard labels an instance ' +
          '`preview ?? title ?? key`.',
      }),
  })
  .meta({
    description:
      'One reference to a document, and where in the referrer it sits. `path` is ' +
      'dotted and root-relative, with numeric array indexes — `blocks.2.cta` — and ' +
      'empty when the referrer’s whole body is the reference.',
  })

/** `ReferencesView`: everything in the environment that points at a document. */
export const referencesViewSchema = z.strictObject({ usedBy: z.array(referenceUseSchema) }).meta({
  description:
    'Every live document in the environment whose current version references this ' +
    'key, once per place it does. Capped at 200. A key that holds nothing still ' +
    'answers: the question is about the referrers, and a reference left dangling is ' +
    'exactly what somebody opens this to find.',
})

/** `PublishBlocker`: one reason a publish would be refused, and what it is about. */
export const publishBlockerSchema = z
  .strictObject({
    path: z.string(),
    message: z.string(),
    target: z.string().nullable(),
  })
  .meta({
    description:
      'One entry of `problems`, taken apart: `path` is the field the refusal is reported ' +
      'at, `message` is the sentence, and `target` is the key of the document the refusal ' +
      'is about — `null` when it is about this body alone, such as a field the schema ' +
      'requires and the body does not hold.',
  })

/** `PublishImpactView`: what publishing one document would do, before it is done. */
export const publishImpactViewSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /** The version that would go live. */
    version: z.number(),
    status: z.enum(['published', 'unchanged']),
    /** Sorted by key then locale, capped at 200 per hop. */
    affects: z.array(z.strictObject({ key: z.string(), locale: z.string() })),
    /** Present, and `true`, when a hop found more than the cap. */
    affectsTruncated: z.literal(true).optional(),
    /** The cap itself, and how deep the walk goes: the dialog labels its limits from these. */
    affectsLimit: z.number().int(),
    affectsDepth: z.number().int(),
    fallbackLocales: z.array(z.string()),
    /**
     * Field path → message, as the publish’s own 422 keys them minus the
     * `documents.N.` prefix.
     */
    problems: z.record(z.string(), z.string()),
    /** The same refusals, one per entry, with the document each is about. */
    blockers: z.array(publishBlockerSchema),
  })
  .meta({
    description:
      'What publishing this document would do, computed by running every check the ' +
      'publish runs and then rolling back. `affects` lists live documents whose ' +
      '*published* body inlines this key, two hops deep — the same distance the delivery ' +
      'cache forgets on a publish. Publishing a non-default locale lists each affected ' +
      'document once, under the locale of the reader whose rendering changes: an inlined ' +
      'reference is resolved in the reader’s locale, so a referrer live only in the ' +
      'default locale is reached too. What is left out of `affects`: a document that only ' +
      '*links* to this key, because a link is served as written and reading it is a second ' +
      'request; anything past `affectsLimit` documents at one level, which sets ' +
      '`affectsTruncated`; and anything more than `affectsDepth` levels away. ' +
      '`fallbackLocales` is only ever non-empty when the default locale is being ' +
      'published. `problems` empty means the publish would go through, and `blockers` is ' +
      'the same list with the document each refusal is about.',
  })

/** `ReviewStatus`: whether a translation still reflects the source it was reviewed against. */
export const reviewStatusSchema = z
  .strictObject({
    needed: z.boolean(),
    /** Null exactly when `needed` is false. */
    reason: z.enum(REVIEW_REASONS).nullable(),
    reviewedSourceVersion: z.number().nullable(),
    reviewedVersion: z.number().nullable(),
    reviewedBy: z.string().nullable(),
    reviewedAt: nullableIsoDateTime,
    /** The source's current version, so a screen can say “v3 → v5”. */
    sourceVersion: z.number().nullable(),
  })
  .meta({
    description:
      'Whether this translation still reflects the source it was reviewed against, ' +
      'measured on *drafts* like the completeness beside it. A review names two version ' +
      'numbers — the source’s and the translation’s — and either moving on needs another ' +
      'look: `never` (nobody has looked), `source-changed`, `translation-changed`, ' +
      '`source-removed`, `source-locale-changed`. Version numbers rather than content ' +
      'hashes, so a metadata-only save cannot flag a review and a screen can say ' +
      '“reviewed against v3; the source is v5 now”. Any source content change flags, ' +
      'including a restore of an earlier version: that is conservative on purpose, and ' +
      'the reason is reported so it can be dismissed in one action.',
  })

/** `TranslationStatus`: how complete one locale of a key is. */
export const translationStatusSchema = z
  .strictObject({
    locale: z.string(),
    state: z.enum(TRANSLATION_STATES),
    /** Dotted, root-relative, never a shared path; empty unless `partial`. */
    fallbacks: z.array(z.string()),
    version: z.number().nullable(),
    publishedVersion: z.number().nullable(),
    /** Null for the default locale and for a locale with no row: neither is reviewed. */
    review: reviewStatusSchema.nullable(),
  })
  .meta({
    description:
      'One locale of a key: whether it exists, what it still inherits, and whether it ' +
      'still reflects the source it was reviewed against. Completeness and review are ' +
      'separate facts — a `translated` entry can need review, and a `partial` one can ' +
      'have been reviewed.',
  })

/** `TranslationsView`: every project locale of one key. */
export const translationsViewSchema = z
  .strictObject({
    key: z.string(),
    defaultLocale: z.string(),
    locales: z.array(translationStatusSchema),
  })
  .meta({
    description:
      'Every locale the project has, in its order, and how complete each is for this key ' +
      '— measured on the *current* versions, which is what the dashboard edits, with the ' +
      'same merge a save and a publish use. `source` is the default locale; `missing` is a ' +
      'locale with no row; `partial` inherits at least one translatable field; ' +
      '`translated` inherits none. Fields the component shares across locales ' +
      '(`translatable: false`) are never counted as missing. Markdown and text documents ' +
      'are `missing` or `translated`, never `partial`.',
  })

/** `LakeFieldLocale`: one locale of one field of a data lake. */
export const lakeFieldLocaleSchema = z
  .strictObject({
    state: z.enum(LAKE_FIELD_STATES),
    /** Absent for a json copy, and wherever delivery would answer null. */
    preview: z.string().optional(),
  })
  .meta({
    description:
      'What a site reading the lake gets in this locale. `published`: this locale has its ' +
      'own published version of the copy. `draft`: it has a row with no published version, ' +
      'so delivery falls back to the default locale or answers null. `inherited`: it has no ' +
      'row, and delivery answers the default locale’s published version. `missing`: nothing ' +
      'is published here or in the default locale, and delivery answers null. `preview` is ' +
      'the string delivery would serve, trimmed and cut to 120 characters — absent for a ' +
      'json copy and for `missing`.',
  })

/** `LakeFieldView`: one field of a data lake, and its copy in every project locale. */
export const lakeFieldViewSchema = z
  .strictObject({
    name: z.string(),
    /** The copy the field points at, as the lake stores it. */
    key: z.string(),
    exists: z.boolean(),
    type: z.enum(DOCUMENT_TYPES).nullable(),
    title: z.string().nullable(),
    /** Every project locale when the copy exists; empty when it does not. */
    locales: z.record(z.string(), lakeFieldLocaleSchema),
  })
  .meta({
    description:
      'One field and the copy it points at. `name` is the field’s path: 1 to 8 segments ' +
      'of letters, numbers, `-` and `_`, joined by `.`, at most 256 characters, and no ' +
      'segment is `__proto__` — such as `errors.card-declined`. A path is a copy or a ' +
      'group of other paths, never both. A 1.4.0 field name is a one-segment path. ' +
      '`exists` is whether the copy has a live row in ' +
      'any locale; `type` and `title` come from its default-locale row, otherwise from the ' +
      'first. A copy that does not exist — or a key a lake cannot hold — is `exists: false` ' +
      'with `type` and `title` null and no locales.',
  })

/** `LakeFieldsView`: the fields of a data lake's current version. */
export const lakeFieldsViewSchema = z
  .strictObject({
    name: z.string(),
    /** The lake's current version — the draft head, which is what this describes. */
    version: z.number(),
    publishedVersion: z.number().nullable(),
    fields: z.array(lakeFieldViewSchema),
  })
  .meta({
    description:
      'The lake’s current version (the draft head) and its fields in the order the lake ' +
      'stores them, each with its copy’s state in every project locale.',
  })

/** `PublishResult`: the state of one document after a publish or an unpublish. */
export const publishResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    /** The version live now, or null when nothing is. */
    version: z.number().nullable(),
    publishedAt: nullableIsoDateTime,
    status: z.enum(PUBLISH_STATUSES),
  })
  .meta({
    description:
      'What became of one document. `unchanged` means it was already where it was ' +
      'asked to be, which is not the same as failing.',
  })

/** What `POST /publish` and `POST /unpublish` answer: one entry per target. */
export const publishResponseSchema = z
  .strictObject({ results: z.array(publishResultSchema) })
  .meta({ description: 'The state of every document in the batch after the call.' })

/** `WorkQueueItem`: one locale of one key that needs doing something about. */
export const workQueueItemSchema = z
  .strictObject({
    key: z.string(),
    /** The row’s locale — for `missing`, the locale that has no row. */
    locale: z.string(),
    title: z.string().nullable(),
    type: z.enum(DOCUMENT_TYPES),
    /** The component in force for the *key*: what the `schema` filter matches. */
    effectiveSchema: z.string().nullable(),
    version: z.number().nullable(),
    publishedVersion: z.number().nullable(),
    /** Null for `missing`: there is no row to have been touched. */
    updatedAt: nullableIsoDateTime,
    state: z.enum(TRANSLATION_STATES),
    fallbacks: z.array(z.string()),
    review: reviewStatusSchema.nullable(),
  })
  .meta({
    description:
      'One locale of one key with something outstanding. Completeness (`state`, ' +
      '`fallbacks`), review (`review`) and publication (`version` against ' +
      '`publishedVersion`) travel together because they are separate facts: a ' +
      '`translated` row can need review and still hold unpublished edits. For the ' +
      '`missing` view the row does not exist, so `title` and `type` come from the key’s ' +
      'default-locale row and the versions and `updatedAt` are null.',
  })

/** `WorkQueuePage`: one page of the queue, and where the scan stopped. */
export const workQueuePageSchema = z
  .strictObject({
    view: z.enum(WORK_QUEUE_VIEWS),
    items: z.array(workQueueItemSchema),
    /** Opaque. Null when nothing is left to scan. */
    nextCursor: z.string().nullable(),
    scanned: z.number(),
  })
  .meta({
    description:
      'One page of unfinished work. The cursor is where the *scan* stopped rather than ' +
      'where the matches stopped — a request looks at a bounded number of keys and says ' +
      'how many in `scanned` — so a view that matches almost nothing still terminates ' +
      'instead of paging for ever. Keep following `nextCursor` until it is null; a page ' +
      'with no items and a cursor is a normal answer, not the end.',
  })
