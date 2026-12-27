import { isObject } from './json-schema-problems'
import { bareRefNames } from './schema-refs'
import { CODE_LANGUAGES, ROLES, type CodeLanguage, type Role } from './schema-form/field-spec'
// `orderedNames` is imported rather than copied: §2.2's reader is one rule, and
// this file and `simple-schema.ts` held it twice, byte for byte. They agreed;
// nothing kept them agreeing.
import { analyseSchema, orderedNames, REASONS } from './schema-form/simple-schema'

/**
 * A component as the builder holds it, and the JSON Schema it is (§3.5).
 *
 * Two functions and one model, tested as one: `emit → parse → emit` is identity
 * for every type the builder offers. That is what makes the builder and the
 * JSON tab two views of one draft rather than two formats — a person who edits
 * the JSON and goes back to the builder finds their own schema there, and a
 * save from either writes the same bytes.
 */

/** The twenty-four types the builder offers, grouped as the select groups them. */
export type BuilderType =
  | 'text'
  | 'longtext'
  | 'markdown'
  | 'richtext'
  | 'code'
  | 'template'
  | 'plural'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'select'
  | 'date'
  | 'datetime'
  | 'url'
  | 'email'
  | 'image'
  | 'video'
  | 'file'
  | 'link'
  | 'reference'
  | 'list'
  | 'group'
  | 'component'
  | 'blocks'

export type TypeGroup = 'Text' | 'Values' | 'Media' | 'Links' | 'Structure'

/** The select's own contents, in §3.4's order and with §3.4's labels. */
export const BUILDER_TYPES: readonly { value: BuilderType; label: string; group: TypeGroup }[] = [
  { value: 'text', label: 'Text', group: 'Text' },
  { value: 'longtext', label: 'Long text', group: 'Text' },
  { value: 'markdown', label: 'Markdown', group: 'Text' },
  { value: 'richtext', label: 'Rich text', group: 'Text' },
  { value: 'code', label: 'Code', group: 'Text' },
  { value: 'template', label: 'Text with placeholders', group: 'Text' },
  { value: 'plural', label: 'Plural text', group: 'Text' },
  { value: 'number', label: 'Number', group: 'Values' },
  { value: 'integer', label: 'Integer', group: 'Values' },
  { value: 'boolean', label: 'Boolean', group: 'Values' },
  { value: 'select', label: 'Select', group: 'Values' },
  { value: 'date', label: 'Date', group: 'Values' },
  { value: 'datetime', label: 'Date and time', group: 'Values' },
  { value: 'url', label: 'URL', group: 'Values' },
  { value: 'email', label: 'Email', group: 'Values' },
  { value: 'image', label: 'Image', group: 'Media' },
  { value: 'video', label: 'Video', group: 'Media' },
  { value: 'file', label: 'File', group: 'Media' },
  { value: 'link', label: 'Link', group: 'Links' },
  { value: 'reference', label: 'Reference', group: 'Links' },
  { value: 'list', label: 'List', group: 'Structure' },
  { value: 'group', label: 'Group', group: 'Structure' },
  { value: 'component', label: 'Component', group: 'Structure' },
  { value: 'blocks', label: 'Block list', group: 'Structure' },
]

/**
 * The types §3.6 offers a default for, and no others.
 *
 * A template's default is text like any other, held to its placeholders. A
 * plural takes none: its forms are the locale's of the row it lands in, which
 * a schema does not know, and the API refuses one (`NO_DEFAULT_HERE`).
 */
export const OFFERS_DEFAULT: ReadonlySet<BuilderType> = new Set<BuilderType>([
  'text',
  'longtext',
  'markdown',
  'code',
  'template',
  'number',
  'integer',
  'boolean',
  'select',
  'date',
  'datetime',
  'url',
  'email',
  'list',
])

/** The types that may not be a group's sub-field (§3.5: one inline level). */
export const LEAF_ONLY: ReadonlySet<BuilderType> = new Set<BuilderType>([
  'group',
  'component',
  'blocks',
])

/** §3.3's and §3.5's bounds, stated so a control can say them rather than discover them. */
export const MAX_ROOT_FIELDS = 100
export const MAX_GROUP_FIELDS = 50
export const MAX_BLOCKS = 20
export const MAX_OPTIONS = 100
export const MAX_OPTION_LENGTH = 80
export const MAX_NAME_LENGTH = 64
export const MAX_LABEL_LENGTH = 80
export const MAX_HELP_LENGTH = 200
export const MAX_TITLE_LENGTH = 80
export const MAX_DESCRIPTION_LENGTH = 500

export { CODE_LANGUAGES }

/** What a list may hold: the three primitives, with `integer` told apart. */
export type ItemKind = 'string' | 'number' | 'integer' | 'boolean'

/** What a row of the builder's list holds. */
export interface BuilderField {
  /**
   * The row's identity while it is on screen, and never saved.
   *
   * A name is what a property is called and a person is in the middle of
   * typing it: keying the list by name would remount the row on every
   * keystroke and take the focus with it. So a row has an id of its own, made
   * when it is added and thrown away on save.
   */
  id: string
  name: string
  type: BuilderType
  label: string
  help: string
  required: boolean
  translatable: boolean
  /** Select: 1–100 options, each 1–80 characters, unique. */
  options: string[]
  /** Code: one of the thirteen. */
  language: CodeLanguage
  /** List: what the list holds. */
  itemKind: ItemKind
  /** Component and Reference: the component's name, or `*` for any. */
  target: string
  /** Block list: 1–20 allowed components. */
  blocks: string[]
  /**
   * Text with placeholders and Plural text: the `{{ names }}` the text, or each
   * form, must hold, in declared order. Written only when there is one, since
   * an empty list says nothing a missing one does not.
   */
  placeholders: string[]
  /** Image, Video, File: the bounds of file storage §8.2. */
  accept: string[]
  maxBytes?: number
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  uniqueItems: boolean
  /** The value the field starts with, as its own control typed it (§3.6). */
  default?: unknown
  /**
   * `x-quillet.role`, carried the same way `page` is carried on
   * `BuilderComponent` — no control of its own, so a role written by hand (the
   * seeded SEO group's, or anybody else's) survives the next builder save
   * instead of being dropped as though the person had never set it (§3.8).
   */
  role?: Role
  /** A Group's own fields: 1–50, leaves only. */
  fields: BuilderField[]
}

export interface BuilderComponent {
  /**
   * The `$schema` this body declares, or `''`.
   *
   * Carried rather than controlled. `ROOT_KEYWORDS` admits it — the API permits
   * the 2020-12 dialect and refuses every other (`WRONG_DIALECT`) — so a
   * component that arrived with one parsed cleanly and then lost it on the next
   * builder save: the builder rewriting a schema it did not open, which §3.8
   * exists to forbid. There is no control for it and there should not be one;
   * what there has to be is the keyword still there afterwards.
   *
   * Optional, because a component written by hand — a test fixture, a seed —
   * is about its fields and should not have to mention a keyword it does not
   * carry. `readComponent` always sets it.
   */
  dialect?: string
  title: string
  description: string
  /** The name of a root string field, or `''` for None. */
  preview: string
  singleton: boolean
  /**
   * Whether this component describes a page (design §3.4) — carried the same
   * way `singleton` is, with no control of its own: the flag is a decision the
   * New page route's seed makes once, on the way in, and the builder's job is
   * only to keep it from being lost on the next save. Without this, opening a
   * seeded page on the Builder tab and saving would silently un-flag it — the
   * one thing the seed exists to make true.
   */
  page: boolean
  fields: BuilderField[]
}

let sequence = 0

/** A new row: Text, translatable, nothing set. */
export function newField(): BuilderField {
  sequence += 1
  return {
    id: `field-${sequence}`,
    name: '',
    type: 'text',
    label: '',
    help: '',
    required: false,
    translatable: true,
    options: [],
    language: 'plain',
    itemKind: 'string',
    target: '',
    blocks: [],
    placeholders: [],
    accept: [],
    uniqueItems: false,
    fields: [],
  }
}

/** An empty component, which is what New component opens on. */
export function newComponent(): BuilderComponent {
  return {
    dialect: '',
    title: '',
    description: '',
    preview: '',
    singleton: false,
    page: false,
    fields: [],
  }
}

// ── emitting ────────────────────────────────────────────────────────────────

/**
 * A property's `x-quillet`, or nothing when it would be empty.
 *
 * One object for all of it, because §3.5 says label, help, translatable and
 * the widget keys share one — two would be a schema no reader is written for.
 */
function extensionFor(field: BuilderField): Record<string, unknown> | undefined {
  const x: Record<string, unknown> = {}
  if (field.label !== '') x.label = field.label
  if (field.help !== '') x.help = field.help
  // Written only when it is off: `true` is the keyword's default, and writing
  // it on every field would put a keyword in every property for no fact.
  if (!field.translatable) x.translatable = false
  // Carried, not controlled — the same reason `page` survives a save with no
  // widget of its own: a role is set by hand (or seeded, as the SEO group is)
  // and the builder's job is only to not lose it (§3.8).
  if (field.role !== undefined) x.role = field.role
  switch (field.type) {
    case 'longtext':
      x.widget = 'textarea'
      break
    case 'markdown':
      x.widget = 'markdown'
      break
    case 'richtext':
      x.widget = 'richtext'
      break
    case 'code':
      x.widget = 'code'
      x.language = field.language
      break
    case 'template':
    case 'plural':
      x.widget = field.type
      if (field.placeholders.length > 0) x.placeholders = [...field.placeholders]
      break
    case 'image':
    case 'video':
    case 'file':
      x.widget = field.type
      if (field.accept.length > 0) x.accept = [...field.accept]
      if (field.maxBytes !== undefined) x.maxBytes = field.maxBytes
      break
    case 'link':
      x.widget = 'link'
      break
    case 'reference':
      x.ref = field.target
      break
    default:
      break
  }
  return Object.keys(x).length === 0 ? undefined : x
}

/** One field as its property schema (§3.5), and nothing else. */
export function emitField(field: BuilderField): Record<string, unknown> {
  // An embedded component is the one shape with no `x-quillet` at all: §3.5
  // gives the whole emission as `{ "$ref": "<name>" }`, so a Component field
  // offers no Label, Help or Translatable to lose.
  if (field.type === 'component') return { $ref: field.target }

  const property: Record<string, unknown> = {}
  const x = extensionFor(field)

  switch (field.type) {
    case 'blocks':
      property.type = 'array'
      property.items = { oneOf: field.blocks.map((name) => ({ $ref: name })) }
      if (field.minItems !== undefined) property.minItems = field.minItems
      if (field.maxItems !== undefined) property.maxItems = field.maxItems
      break
    case 'group': {
      property.type = 'object'
      property.properties = Object.fromEntries(
        field.fields.map((sub) => [sub.name, emitField(sub)]),
      )
      const required = field.fields.filter((sub) => sub.required).map((sub) => sub.name)
      if (required.length > 0) property.required = required
      property.additionalProperties = false
      // The one property whose `x-quillet` is written for a reason other than
      // its own settings: the order *is* content (§2.2), so a reorder that
      // lived in key position would hash equal to the head and be dropped as a
      // no-op. Left out only for a group with nothing in it — the API refuses
      // an empty `order` ("List at least one field.", `x-quillet.ts`), and an
      // order with nothing in it records nothing.
      const inner =
        field.fields.length === 0 ? { ...x } : { ...x, order: field.fields.map((sub) => sub.name) }
      if (Object.keys(inner).length > 0) property['x-quillet'] = inner
      return property
    }
    case 'list':
      property.type = 'array'
      property.items = { type: field.itemKind }
      if (field.minItems !== undefined) property.minItems = field.minItems
      if (field.maxItems !== undefined) property.maxItems = field.maxItems
      if (field.uniqueItems) property.uniqueItems = true
      break
    case 'image':
    case 'video':
    case 'file':
    case 'link':
    case 'reference':
    case 'plural':
      property.type = 'object'
      break
    case 'number':
    case 'integer':
      property.type = field.type === 'integer' ? 'integer' : 'number'
      if (field.minimum !== undefined) property.minimum = field.minimum
      if (field.maximum !== undefined) property.maximum = field.maximum
      break
    case 'boolean':
      property.type = 'boolean'
      break
    case 'select':
      property.type = 'string'
      property.enum = [...field.options]
      break
    case 'date':
      property.type = 'string'
      property.format = 'date'
      break
    case 'datetime':
      property.type = 'string'
      property.format = 'date-time'
      break
    case 'url':
      property.type = 'string'
      property.format = 'uri'
      break
    case 'email':
      property.type = 'string'
      property.format = 'email'
      break
    case 'richtext':
    case 'code':
      property.type = 'string'
      break
    // A template is text with holes in it, bounded as text is: the bounds
    // count the text as written, `{{ name }}` and all.
    case 'template':
    default:
      property.type = 'string'
      if (field.minLength !== undefined) property.minLength = field.minLength
      if (field.maxLength !== undefined) property.maxLength = field.maxLength
      break
  }
  // Rich text and code take a `maxLength` and nothing else from the string bounds.
  if ((field.type === 'richtext' || field.type === 'code') && field.maxLength !== undefined) {
    property.maxLength = field.maxLength
  }
  // Only where §3.6 offers one. A value left behind by a type change is not
  // emitted under the new type: the API refuses a default on a media, link,
  // reference or block-list property, and the refusal would name a control the
  // person cannot see.
  if (OFFERS_DEFAULT.has(field.type) && field.default !== undefined) {
    property.default = field.default
  }
  if (x !== undefined) property['x-quillet'] = x
  return property
}

/** The component as the document body the API stores (§3.5's root). */
export function emitSchema(component: BuilderComponent): Record<string, unknown> {
  const x: Record<string, unknown> = {}
  if (component.preview !== '') x.preview = component.preview
  if (component.singleton) x.singleton = true
  if (component.page) x.page = true
  // Written whenever there is one, whatever else is left out: the order *is*
  // content (§2.2), and a save that dropped it would be a reorder the content
  // hash cannot see. A component with no fields has no order, and says so by
  // leaving the keyword out — the API refuses an empty array outright ("List
  // at least one field.", `apps/api/src/schemas/x-quillet.ts`), so the empty
  // component the New component dialog writes would not be saveable otherwise.
  if (component.fields.length > 0) x.order = component.fields.map((field) => field.name)

  // First, where a `$schema` belongs and where the parser will find it again.
  const schema: Record<string, unknown> = {}
  if (component.dialect !== undefined && component.dialect !== '') {
    schema.$schema = component.dialect
  }
  schema.type = 'object'
  if (component.title !== '') schema.title = component.title
  if (component.description !== '') schema.description = component.description
  schema.properties = Object.fromEntries(
    component.fields.map((field) => [field.name, emitField(field)]),
  )
  const required = component.fields.filter((field) => field.required).map((field) => field.name)
  if (required.length > 0) schema.required = required
  schema.additionalProperties = false
  if (Object.keys(x).length > 0) schema['x-quillet'] = x
  return schema
}

// ── parsing ─────────────────────────────────────────────────────────────────

export type ParseResult =
  { buildable: true; component: BuilderComponent } | { buildable: false; reason: string }

/** The keywords the builder writes at the root, and nothing else. */
const ROOT_KEYWORDS = new Set([
  'type',
  'title',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'x-quillet',
  '$schema',
])

/** The keywords the builder writes on a property, by what it writes them for. */
const PROPERTY_KEYWORDS = new Set([
  'type',
  'format',
  'enum',
  'items',
  'properties',
  'required',
  'additionalProperties',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'uniqueItems',
  'default',
  'x-quillet',
  '$ref',
])

/**
 * The `x-quillet.widget` values the builder writes, and no others.
 *
 * An unknown *key* under `x-quillet` is refused with a sentence and an unknown
 * *value* used to be dropped in silence — `widget: "slug"` parsed as Text and
 * re-emitted without it, which is the builder rewriting a schema it did not
 * open (§3.8). Unreachable today, because the API keeps `widget` a closed enum
 * (`apps/api/src/schemas/x-quillet.ts`), and refused here anyway: the rule is
 * about what the builder may write back, not about what the server happens to
 * allow this week.
 */
const WIDGETS: ReadonlySet<string> = new Set([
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
])

/** What to say about a widget the builder cannot draw (§3.8). */
function noWidget(widget: string, path: string): string {
  return `This component draws \`${path}\` with the widget \`${widget}\`, which the builder does not know. Edit it as JSON.`
}

/** What to say about a keyword the builder has no control for (§3.8). */
function noControl(keyword: string, path: string): string {
  return `This component uses \`${keyword}\` on \`${path}\`, which the builder has no control for. Edit it as JSON.`
}

function noRootControl(keyword: string): string {
  return `This component uses \`${keyword}\` at its root, which the builder has no control for. Edit it as JSON.`
}

/**
 * The first keyword in schema order that the builder cannot write, or `null`.
 *
 * Schema order rather than field order, because the person is about to read
 * the sentence and then look at the JSON: the line nearest the top is the one
 * they will find first, and the one they can act on before the others exist.
 */
function unwritable(schema: Record<string, unknown>, path: string): string | null {
  for (const keyword of Object.keys(schema)) {
    if (!PROPERTY_KEYWORDS.has(keyword)) return noControl(keyword, path)
  }
  const widget = extensionOf(schema).widget
  if (typeof widget === 'string' && !WIDGETS.has(widget)) return noWidget(widget, path)
  const properties = schema.properties
  if (isObject(properties)) {
    for (const [name, sub] of Object.entries(properties)) {
      if (!isObject(sub)) continue
      const found = unwritable(sub, path === '' ? name : `${path}.${name}`)
      if (found !== null) return found
    }
  }
  const items = schema.items
  if (isObject(items) && !('oneOf' in items)) {
    const found = unwritable(items, `${path}.items`)
    if (found !== null) return found
  }
  return null
}

/**
 * A stand-in body for every component this schema names.
 *
 * `parseSchema` reads the whole component without a closure — a `$ref` is a
 * target *name* here, not a body — but `analyseSchema` needs one to answer at
 * all. So every referenced name maps to an empty root, which is enough for a
 * verdict about *this* schema's shape and is why the builder never blames a
 * round trip on a component that happens not to be loaded.
 */
function closureOf(schema: unknown): Record<string, unknown> {
  const closure: Record<string, unknown> = {}
  for (const name of bareRefNames(schema)) {
    closure[name] = { type: 'object', properties: {} }
  }
  return closure
}

export function parseSchema(schema: unknown): ParseResult {
  // Form-editable first. A schema outside §3.7 gets §3.7's sentence, because
  // the sentence names the shape and the shape is the reason (§3.8).
  const analysis = analyseSchema(schema, closureOf(schema))
  if (analysis.simple === false) return { buildable: false, reason: analysis.reason }
  if (!isObject(schema)) return { buildable: false, reason: REASONS.root }

  for (const keyword of Object.keys(schema)) {
    if (!ROOT_KEYWORDS.has(keyword)) return { buildable: false, reason: noRootControl(keyword) }
  }
  const properties = isObject(schema.properties) ? schema.properties : {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) continue
    const found = unwritable(property, name)
    if (found !== null) return { buildable: false, reason: found }
  }
  return { buildable: true, component: readComponent(schema, properties) }
}

/** `x-quillet` on a node, as an object. */
function extensionOf(schema: Record<string, unknown>): Record<string, unknown> {
  const x = schema['x-quillet']
  return isObject(x) ? x : {}
}

function stringOr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}

/** The mirror of `emitSchema`: the root, and its fields in display order. */
function readComponent(
  schema: Record<string, unknown>,
  properties: Record<string, unknown>,
): BuilderComponent {
  const x = extensionOf(schema)
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : [])
  return {
    dialect: stringOr(schema.$schema),
    title: stringOr(schema.title),
    description: stringOr(schema.description),
    preview: stringOr(x.preview),
    singleton: x.singleton === true,
    page: x.page === true,
    fields: orderedNames(schema, properties).map((name) =>
      readField(name, properties[name], required.has(name)),
    ),
  }
}

/** One property, as the row that emits exactly it. */
function readField(name: string, property: unknown, required: boolean): BuilderField {
  const field = { ...newField(), name, required }
  if (!isObject(property)) return field
  const x = extensionOf(property)
  field.label = stringOr(x.label)
  field.help = stringOr(x.help)
  field.translatable = x.translatable !== false
  if (ROLES.includes(x.role as Role)) field.role = x.role as Role

  if (typeof property.$ref === 'string') {
    return {
      ...field,
      type: 'component',
      label: '',
      help: '',
      translatable: true,
      role: undefined,
      target: property.$ref,
    }
  }

  if (property.type === 'array') {
    const items = property.items
    field.minItems = numberOr(property.minItems)
    field.maxItems = numberOr(property.maxItems)
    if (isObject(items) && Array.isArray(items.oneOf)) {
      field.type = 'blocks'
      field.blocks = items.oneOf.flatMap((entry) =>
        isObject(entry) && typeof entry.$ref === 'string' ? [entry.$ref] : [],
      )
      return field
    }
    field.type = 'list'
    field.uniqueItems = property.uniqueItems === true
    // The one kind whose `default` this branch used to walk past. §3.6 offers
    // a List a default and `emitField` writes it, so not reading it back made
    // `emit → parse → emit` lossy for exactly one of the types — and
    // silently, because the draft's baseline holds the re-emitted body too, so
    // the screen was not dirty and the next save deleted it from the stored
    // schema. The block-list branch above returns before this on purpose: §3.6
    // offers no default there and the API refuses one.
    field.default = property.default
    const kind = isObject(items) ? items.type : undefined
    field.itemKind = kind === 'number' || kind === 'integer' || kind === 'boolean' ? kind : 'string'
    return field
  }

  if (property.type === 'object') {
    if (typeof x.ref === 'string') return { ...field, type: 'reference', target: x.ref }
    if (x.widget === 'image' || x.widget === 'video' || x.widget === 'file') {
      return {
        ...field,
        type: x.widget,
        accept: Array.isArray(x.accept) ? x.accept.map(String) : [],
        maxBytes: numberOr(x.maxBytes),
      }
    }
    if (x.widget === 'link') return { ...field, type: 'link' }
    if (x.widget === 'plural') {
      return { ...field, type: 'plural', placeholders: placeholdersOf(x) }
    }
    const properties = isObject(property.properties) ? property.properties : {}
    const required = new Set(Array.isArray(property.required) ? property.required.map(String) : [])
    return {
      ...field,
      type: 'group',
      fields: orderedNames(property, properties).map((sub) =>
        readField(sub, properties[sub], required.has(sub)),
      ),
    }
  }

  if (property.type === 'number' || property.type === 'integer') {
    return {
      ...field,
      type: property.type === 'integer' ? 'integer' : 'number',
      minimum: numberOr(property.minimum),
      maximum: numberOr(property.maximum),
      default: property.default,
    }
  }

  if (property.type === 'boolean') return { ...field, type: 'boolean', default: property.default }

  // A string, in whichever of its ten shapes.
  field.default = property.default
  field.maxLength = numberOr(property.maxLength)
  if (x.widget === 'template') {
    field.minLength = numberOr(property.minLength)
    return { ...field, type: 'template', placeholders: placeholdersOf(x) }
  }
  if (x.widget === 'richtext') return { ...field, type: 'richtext' }
  if (x.widget === 'code') {
    const language = CODE_LANGUAGES.includes(x.language as CodeLanguage)
      ? (x.language as CodeLanguage)
      : 'plain'
    return { ...field, type: 'code', language }
  }
  if (Array.isArray(property.enum)) {
    return { ...field, type: 'select', options: property.enum.map(String) }
  }
  if (property.format === 'date') return { ...field, type: 'date' }
  if (property.format === 'date-time') return { ...field, type: 'datetime' }
  if (property.format === 'uri') return { ...field, type: 'url' }
  if (property.format === 'email') return { ...field, type: 'email' }
  field.minLength = numberOr(property.minLength)
  if (x.widget === 'textarea') return { ...field, type: 'longtext' }
  if (x.widget === 'markdown') return { ...field, type: 'markdown' }
  return { ...field, type: 'text' }
}

/** The names an `x-quillet` declares, in its order, or none. */
function placeholdersOf(x: Record<string, unknown>): string[] {
  return Array.isArray(x.placeholders) ? x.placeholders.map(String) : []
}

// ── what a field may be called ──────────────────────────────────────────────

const NAME = /^[a-zA-Z][a-zA-Z0-9_]*$/

/** What to say under a field's Name box, or `null` while it is acceptable. */
export function nameProblem(
  name: string,
  siblings: readonly BuilderField[],
  selfId: string,
): string | null {
  if (name === '_component') return '`_component` is reserved.'
  if (name.length > MAX_NAME_LENGTH) return 'Use at most 64 characters.'
  if (!NAME.test(name)) return 'Use letters, numbers and underscores, starting with a letter.'
  const taken = siblings.some((field) => field.id !== selfId && field.name === name)
  return taken ? `Another field is already called \`${name}\`.` : null
}
