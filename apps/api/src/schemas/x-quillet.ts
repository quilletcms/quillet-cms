import type { KeywordDefinition } from 'ajv'
import { z } from 'zod'
import { MAX_PLACEHOLDER_NAME_LENGTH, PLACEHOLDER_NAME } from './placeholders'

/**
 * How many fields one object's `order` may name.
 *
 * The builder's own bound (§3.3: 100 at the root, 50 in a group), stated here
 * because the API is the one that has to hold it — a form cannot be the limit
 * on what a `sync/bulk` may push.
 */
export const MAX_ORDER_ENTRIES = 100

/**
 * The formats a schema author may name.
 *
 * An allow-list rather than all of `ajv-formats`: every format is one more
 * regular expression run against untrusted data. The builder writes four of
 * them — `date` stores `YYYY-MM-DD`, `date-time` stores RFC 3339 **with an
 * offset** (`2026-09-12T08:30:00Z`, `2026-09-12T10:30:00+02:00`; ajv-formats'
 * `date-time` refuses a local time with no zone, and delivery serves the
 * string exactly as stored, so the offset is the author's statement and not
 * the server's), `uri` an absolute URI and `email` an address. `time` and
 * `uuid` are accepted and never written by the builder: a schema carrying one
 * is form-editable but not buildable (§3.7).
 *
 * Lives here rather than in `ajv.ts` so the gate and the engine read one list:
 * the engine registers exactly these and `meta-validation` refuses everything
 * else on save, and a list in two places would let a format be stored that
 * nothing validates.
 */
export const SCHEMA_FORMATS = ['date-time', 'date', 'time', 'uri', 'email', 'uuid'] as const

/**
 * Every widget a property may ask for.
 *
 * One list rather than one per type, with the two halves named separately: the
 * `widget` a string may carry and the `widget` an object may carry are disjoint
 * sets, and that is a rule about two keywords at once — which is why it lives
 * in `meta-validation` and only the union lives here.
 *
 * `image` and `file` arrived with file storage (§8.2 there); `richtext`,
 * `code`, `video` and `link` are this slice's. `template` is text that names
 * `{{ placeholders }}` a client fills in, and declares which ones; `plural`
 * is an object holding one such text per plural form of its locale.
 */
export const WIDGETS = [
  'textarea',
  'markdown',
  'richtext',
  'code',
  'template',
  'image',
  'video',
  'file',
  'link',
  'plural',
] as const

export type Widget = (typeof WIDGETS)[number]

/** The widgets that describe a string body. */
export const STRING_WIDGETS: readonly Widget[] = [
  'textarea',
  'markdown',
  'richtext',
  'code',
  'template',
]

/**
 * The widgets whose value is a file in storage.
 *
 * The three that `accept` and `maxBytes` describe, named separately from the
 * object widgets because `link` is the object widget those two say nothing
 * about: a link holds a key or a URL, so a list of MIME types and a byte
 * budget would be settings for an upload that never happens.
 */
export const FILE_WIDGETS = ['image', 'video', 'file'] as const satisfies readonly Widget[]

/**
 * One of the three, as a type of its own.
 *
 * Narrower than `Widget` because the asset checks are written per family: a
 * function that takes one of these cannot be handed a `link` by mistake, and
 * `satisfies` above is what keeps the list a subset of `WIDGETS` rather than a
 * second spelling of part of it.
 */
export type FileWidget = (typeof FILE_WIDGETS)[number]

/** Whether a widget names a slot whose value is a file in storage. */
export const isFileWidget = (widget: Widget): widget is FileWidget =>
  (FILE_WIDGETS as readonly Widget[]).includes(widget)

/**
 * The widgets that describe an object body: an asset, a link, or a plural.
 *
 * Each defines its own shape, so none of them takes a `default`: there is no
 * control that writes one, and a plural's forms depend on the locale of the
 * row it lands in, which a schema does not know.
 */
export const OBJECT_WIDGETS: readonly Widget[] = [...FILE_WIDGETS, 'link', 'plural']

/**
 * The languages a `code` field may declare.
 *
 * A fixed list because the dashboard loads a CodeMirror language package per
 * entry (§8.2) and the generated types say `string` whichever it is: a language
 * nothing can highlight is a field that silently loses its only feature.
 */
export const CODE_LANGUAGES = [
  'plain',
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'html',
  'css',
  'markdown',
  'yaml',
  'python',
  'sql',
  'shell',
] as const

export type CodeLanguage = (typeof CODE_LANGUAGES)[number]

/**
 * What a field is *for*, as distinct from what it holds.
 *
 * A widget says which control edits a value; a role says what the value means
 * on the page it ends up on — and the preview is the only thing that reads it.
 * Two keywords rather than one because they are genuinely independent: a
 * `textarea` may be a body or an eyebrow, and an `image` may be the hero or a
 * logo in the corner.
 *
 * Every role is optional and every one has an inferred default (design §5.2),
 * so a schema that names none still previews. The keyword exists for the cases
 * inference gets wrong, which is why it ships with the inference rather than
 * after somebody complains about it.
 *
 * `hidden` is the one with no inferred counterpart: nothing is hidden by
 * default, and the keyword is the only way to say a field is not part of the
 * rendered page.
 *
 * Lives here beside `WIDGETS` and for the same reason: the gate below and the
 * dashboard's renderer read one list, and a list in two places is how a role
 * gets stored that nothing knows how to draw.
 */
export const ROLES = [
  'heading',
  'eyebrow',
  'body',
  'media',
  'action',
  'meta',
  'hidden',
  'seo',
] as const

export type Role = (typeof ROLES)[number]

/** What a `role` outside the list is told. */
export const ROLE_CHOICES = `Choose one of: ${ROLES.join(', ')}.`

/**
 * What an `accept` entry may be: a full type, or a family.
 *
 * The same grammar `GET /assets?mime=` takes (file storage §5.3), and that is
 * the point rather than a coincidence — the picker hands a property's `accept`
 * list over to the listing as its filter, so a value one of them would refuse
 * is a media library that opens empty with nothing to say why.
 */
export const ACCEPT_PATTERN = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/

/**
 * How many types one `accept` may list.
 *
 * The listing's own bound on a repeated `mime=`, for the reason above: a
 * twenty-first entry is a filter the picker cannot send.
 */
export const MAX_ACCEPT_ENTRIES = 20

/** What an `accept` entry that is not a MIME type is told. */
export const ACCEPT_IS_A_MIME_TYPE = 'Use a type like image/png, or a family like image/*.'

/**
 * What an empty `accept` is told.
 *
 * Refused rather than read as "anything": an empty list is a property that
 * accepts nothing, which is a field nobody can fill, and an author who meant
 * "any type the project allows" writes no `accept` at all.
 */
export const ACCEPT_NEEDS_ONE = 'List at least one type.'

/** The same for a list past the bound. */
export const acceptAtMost = (count: number): string => `List at most ${count} types.`

/** What a `maxBytes` that is not a whole number of bytes is told. */
export const MAX_BYTES_IS_WHOLE = 'Use a whole number of bytes.'

/** What a `maxBytes` of zero or less is told — a cap no upload could meet. */
export const MAX_BYTES_AT_LEAST_ONE = 'Use at least 1 byte.'

/**
 * How many placeholders one template or plural field may declare.
 *
 * A text naming more than twenty values is a page, not a sentence, and every
 * declared name is one more thing a translator has to carry across.
 */
export const MAX_PLACEHOLDERS = 20

/** What a placeholder that is not a name is told. */
export const PLACEHOLDER_NAME_INVALID = 'A placeholder is a name such as count or user.name.'

/** What a list of placeholders past the bound is told. */
export const placeholdersAtMost = (count: number): string => `List at most ${count} placeholders.`

/** What a `widget` outside the list is told. */
export const WIDGET_CHOICES = `Choose one of: ${WIDGETS.join(', ')}.`

/** What a `language` outside the list is told. */
export const LANGUAGE_CHOICES = `Choose one of: ${CODE_LANGUAGES.join(', ')}.`

/** The one extension keyword a schema may carry, and everything it may say. */
export const xQuilletSchema = z
  .object({
    ref: z
      .string()
      .regex(/^(\*|[a-z0-9][a-z0-9-]*)$/, 'Name a schema, or "*" for any document.')
      .optional(),
    widget: z.enum(WIDGETS, WIDGET_CHOICES).optional(),
    language: z.enum(CODE_LANGUAGES, LANGUAGE_CHOICES).optional(),
    label: z.string().max(80, 'Use at most 80 characters.').optional(),
    help: z.string().max(200, 'Use at most 200 characters.').optional(),
    // `true` is the default and may be written, so the flag is a boolean rather
    // than the literal `false`: a builder that writes what it means is easier
    // to read than one that writes a field's absence.
    translatable: z.boolean('Choose yes or no.').optional(),
    // Content, not presentation: `contentHash` canonicalises objects by sorted
    // key, so a reorder that lived in key position would hash equal to the head
    // and be dropped as a no-op (§2.2).
    order: z
      .array(z.string('Name a field.'), 'List the fields in display order.')
      .min(1, 'List at least one field.')
      .max(MAX_ORDER_ENTRIES, `List at most ${MAX_ORDER_ENTRIES} fields.`)
      .optional(),
    preview: z.string('Name a field.').optional(),
    // Only `true` is meaningful: a component that is not a singleton simply
    // does not carry the key, and `false` would be a second way to say nothing.
    singleton: z.literal(true, 'Leave singleton out unless it is true.').optional(),
    // A shape rather than a rule: `page: true` says this component describes a
    // page, which decides what the dashboard offers for it and nothing about
    // any body. Only `true` is meaningful, for the reason `singleton` gives —
    // a component that is not a page does not carry the key.
    page: z.literal(true, 'Leave page out unless it is true.').optional(),
    // Read by the preview and by nothing else: it constrains no data and
    // appears in no generated type, exactly as `label` and `help` do not.
    role: z.enum(ROLES, ROLE_CHOICES).optional(),
    // File storage §8.2: the types a file field's asset may have, and the
    // largest it may weigh. Spelled out rather than taken as any array of
    // strings — `accept` is handed to the asset listing as a filter, so an
    // entry that is not a MIME type is a picker that silently finds nothing.
    accept: z
      .array(z.string(ACCEPT_IS_A_MIME_TYPE).regex(ACCEPT_PATTERN, ACCEPT_IS_A_MIME_TYPE))
      .min(1, ACCEPT_NEEDS_ONE)
      .max(MAX_ACCEPT_ENTRIES, acceptAtMost(MAX_ACCEPT_ENTRIES))
      .optional(),
    maxBytes: z
      .number(MAX_BYTES_IS_WHOLE)
      .int(MAX_BYTES_IS_WHOLE)
      .min(1, MAX_BYTES_AT_LEAST_ONE)
      .optional(),
    // The names a template's text, or each form of a plural, must hold, each
    // at least once and nothing else. Uniqueness is the gate's (`checkXQuillet`), so a repeated name is
    // reported under the entry that repeats it.
    placeholders: z
      .array(
        z
          .string(PLACEHOLDER_NAME_INVALID)
          .max(MAX_PLACEHOLDER_NAME_LENGTH, PLACEHOLDER_NAME_INVALID)
          .regex(PLACEHOLDER_NAME, PLACEHOLDER_NAME_INVALID),
        'List the placeholders by name.',
      )
      .max(MAX_PLACEHOLDERS, placeholdersAtMost(MAX_PLACEHOLDERS))
      .optional(),
  })
  // Unknown keys are refused rather than stripped: an `x-quillet` the API has
  // never heard of is a hint the dashboard will silently not honour, and a typo
  // in one is worth a 422 while the author still has the schema open.
  .strict()

/** What a `ref` on a property that is not an object is told. */
export const REF_NEEDS_OBJECT = 'A reference property must have type "object".'

/**
 * Accepted everywhere, validated nowhere at run time: the keyword is a message
 * to the dashboard and the type generator, so it constrains the *schema* rather
 * than the data.
 *
 * It still has to be registered, because `strict` mode refuses to compile a
 * schema carrying a keyword it has never heard of — and the meta-schema here is
 * what keeps a typo in one from reaching the dashboard as a silently ignored
 * hint. The shape is checked again by `validateSchemaDocument`, which is also
 * where the rules that span two keywords live: `ref` and the object widgets
 * require `type: "object"`, `code` requires a `language`, `template` requires
 * `type: "string"`, `plural` defines its own forms, the two of them own
 * `placeholders`, and `preview` and `singleton` belong to the root — none of
 * which a keyword meta-schema can express.
 */
export const xQuilletKeyword: KeywordDefinition = {
  keyword: 'x-quillet',
  metaSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string', pattern: '^(\\*|[a-z0-9][a-z0-9-]*)$' },
      widget: { enum: [...WIDGETS] },
      language: { enum: [...CODE_LANGUAGES] },
      label: { type: 'string', maxLength: 80 },
      help: { type: 'string', maxLength: 200 },
      translatable: { type: 'boolean' },
      order: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: MAX_ORDER_ENTRIES,
      },
      preview: { type: 'string' },
      singleton: { const: true },
      page: { const: true },
      role: { enum: [...ROLES] },
      accept: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_ACCEPT_ENTRIES,
        items: { type: 'string', pattern: ACCEPT_PATTERN.source },
      },
      maxBytes: { type: 'integer', minimum: 1 },
      placeholders: {
        type: 'array',
        maxItems: MAX_PLACEHOLDERS,
        uniqueItems: true,
        items: {
          type: 'string',
          maxLength: MAX_PLACEHOLDER_NAME_LENGTH,
          pattern: PLACEHOLDER_NAME.source,
        },
      },
    },
    additionalProperties: false,
  },
}
