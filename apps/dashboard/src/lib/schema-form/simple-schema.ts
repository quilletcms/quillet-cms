import { isObject } from '../json-schema-problems'
import { FILE_WIDGETS, type FileWidget } from '../mime'
import { bareRefNames } from '../schema-refs'
import {
  CODE_LANGUAGES,
  COMPONENT_KEY,
  extensionOf,
  helpOf,
  labelOf,
  roleOf,
  titleOf,
  type BlockSpec,
  type CodeLanguage,
  type FieldSpec,
  type LeafSpec,
  type Named,
  type PrimitiveSpec,
  type StringFormat,
} from './field-spec'

export type {
  BlockSpec,
  BlocksSpec,
  CodeLanguage,
  ComponentSpec,
  FieldSpec,
  GroupSpec,
  LeafSpec,
  MediaWidget,
  Named,
  PrimitiveSpec,
  StringFormat,
  StringWidget,
} from './field-spec'

/**
 * Which schemas a generated form can edit, and what it should draw for each.
 *
 * The rule is deliberately small and deliberately *closed* (design §6): a form
 * that guessed at the half of JSON Schema it does not understand would quietly
 * drop fields on save, and a person would only find out from the site. So a
 * schema is either simple — every property one of a handful of shapes with a
 * control that can hold exactly it — or it is not, and the JSON view stays the
 * escape hatch with one sentence saying why.
 *
 * Closed means closed on *keywords*, not only on types: every keyword a node
 * carries has to be on that kind's list (`ALLOWED` below), and anything else —
 * `not`, `dependentSchemas`, `propertyNames`, a `pattern` on rich text, a
 * keyword a future draft adds — refuses. An allow-list is the only
 * shape of this check that stays true as JSON Schema grows: a deny-list is
 * wrong the day somebody writes a keyword nobody thought to list, and wrong
 * silently, by drawing a form that cannot express the constraint.
 *
 * It is now closed on `x-quillet` too (`refuseExtension`), for exactly the same
 * reason: the extension carries real constraints — a language, an `accept`, a
 * `translatable: false` that decides which locale a field lives in — so a key
 * the rule does not read is a constraint a form would silently ignore.
 *
 * The sentences are part of the contract: somebody reading one is being told
 * why a button is unavailable, so each names the shape that stopped it rather
 * than the keyword the walk tripped over.
 */

/** What to say when a schema is not one a form can generate itself from. */
export const REASONS = {
  root: "The schema's root is not an object with properties.",
  arrayOfObjects: 'Arrays of objects are not editable as a form yet.',
  deepObject: 'Nested objects deeper than one level are not editable as a form yet.',
  composition: 'Schemas using oneOf, anyOf or allOf are not editable as a form yet.',
  openProperties:
    'Schemas with pattern properties or open additional properties are not editable as a form yet.',
  conditional: 'Schemas using const or if/then are not editable as a form yet.',
  composed: 'Schemas that compose other schemas are not editable as a form yet.',
  /** §3.7's new sentences, each naming the shape rather than the keyword. */
  blockListItems:
    'Block lists may only list components; an inline object in `oneOf` is not editable as a form yet.',
  tooDeep: 'Components nested deeper than 5 levels are not editable as a form yet.',
  badFormat: 'Only the date, date and time, URL and email formats are editable as a form yet.',
  codeNeedsLanguage: 'A code field needs a language.',
  reservedComponent: '`_component` is reserved for block lists and cannot be a field.',
  /** Everything with no sentence of its own: a type no control here can hold. */
  unsupported: 'This schema has a field the form cannot edit yet.',
  /** A component that contains itself, named by the schema that closes it. */
  cycle: (name: string) => `\`${name}\` contains itself, which is not editable as a form.`,
  /** An `x-quillet` key the rule does not list. */
  extension: (key: string) => `Schemas using x-quillet.${key} are not editable as a form yet.`,
} as const

/**
 * What to say about a keyword the rule does not know how to draw.
 *
 * The keyword itself, because that is the one word that makes the sentence
 * actionable: "not editable as a form yet" with nothing named leaves somebody
 * looking at a schema they wrote and no idea which line to change. Where a
 * keyword has a sentence of its own above — composition, conditionals, open
 * properties — that one is used instead, since it names the *shape* rather than
 * the spelling.
 */
export function unsupportedKeyword(keyword: string): string {
  return `Schemas using ${keyword} are not editable as a form yet.`
}

/**
 * The keywords that say something *about* a schema without changing what a body
 * may hold, and so cost a form nothing.
 */
const ANNOTATIONS = [
  'title',
  'description',
  'default',
  'examples',
  '$schema',
  '$comment',
  'x-quillet',
  'deprecated',
  'readOnly',
  'writeOnly',
] as const

/**
 * Every keyword each kind of node may carry, and nothing else.
 *
 * One entry per shape the walk below can end at — an object with properties, a
 * bare `$ref`, a reference by `x-quillet.ref`, and the kinds of leaf. The
 * bounds are per kind on purpose: `minLength` on a number and `minimum` on a
 * string are both constraints no control here honours, so both refuse rather
 * than being quietly ignored.
 *
 * `additionalProperties` is on the object list as a *name*; that it may only be
 * `false` is `refuseOpenProperties`'s business, which has the better sentence
 * for the other case. `pattern` is on the `text` list only — a plain text field
 * and a template, not rich text, code or a list's item — because the editor's
 * validator words a value that fails it under that field's box
 * (`Does not match the expected format.`), so the box never takes what the
 * schema will refuse without saying so. Nothing else here holds the pattern:
 * the form edits values, not the schema, and the builder refuses a schema
 * that carries one, so no save writes it back without it.
 */
const ALLOWED: Record<string, ReadonlySet<string>> = {
  object: new Set([...ANNOTATIONS, 'type', 'properties', 'required', 'additionalProperties']),
  reference: new Set([...ANNOTATIONS, '$ref']),
  ref: new Set([...ANNOTATIONS, 'type']),
  asset: new Set([...ANNOTATIONS, 'type']),
  link: new Set([...ANNOTATIONS, 'type']),
  // A plural's forms are its locale's: `properties` on one is a second,
  // locale-blind answer to the question the widget answers, and the API
  // refuses it (`pluralDefinesItsShape`). A template has no entry: it is a
  // string, and takes what a plain text field takes.
  plural: new Set([...ANNOTATIONS, 'type']),
  string: new Set([...ANNOTATIONS, 'type', 'enum', 'format', 'minLength', 'maxLength']),
  text: new Set([...ANNOTATIONS, 'type', 'enum', 'format', 'minLength', 'maxLength', 'pattern']),
  number: new Set([...ANNOTATIONS, 'type', 'minimum', 'maximum']),
  boolean: new Set([...ANNOTATIONS, 'type']),
  array: new Set([...ANNOTATIONS, 'type', 'items', 'minItems', 'maxItems', 'uniqueItems']),
}

/**
 * The `x-quillet` keys the rule knows, per position.
 *
 * `preview`, `singleton` and `page` are facts about a *component* — which
 * field labels its instances, how many there may be, and whether it describes
 * a page rather than a property — so they belong to a root and nowhere else. A
 * property carrying one is somebody's mistake rather than a constraint this
 * could honour.
 */
const PROPERTY_EXTENSION: ReadonlySet<string> = new Set([
  'label',
  'help',
  'translatable',
  'widget',
  'language',
  'ref',
  'accept',
  'maxBytes',
  'order',
  'role',
])
const ROOT_EXTENSION: ReadonlySet<string> = new Set([
  ...PROPERTY_EXTENSION,
  'preview',
  'singleton',
  'page',
])

/**
 * The keys a template or a plural field may carry: a property's, and the
 * `placeholders` the two widgets read. Anywhere else the key is a rule nothing
 * would honour, and the API refuses it there (`PLACEHOLDERS_NEED_WIDGET`).
 */
const PLACEHOLDER_EXTENSION: ReadonlySet<string> = new Set([...PROPERTY_EXTENSION, 'placeholders'])

/** The reserved property no author may declare (§4.2). */
const RESERVED = COMPONENT_KEY

/**
 * A leaf's own shape, before the name, label and flags every field carries.
 *
 * Distributed over the union rather than `Omit`ped as one type, because `Omit`
 * over a union collapses it into one object with the properties they share —
 * which is how a `code` field would come to be allowed an `enum`.
 */
type WithoutName<T> = T extends unknown ? Omit<T, keyof Named> : never
type LeafBody = WithoutName<
  Extract<LeafSpec, { kind: 'string' | 'number' | 'boolean' | 'richtext' | 'code' | 'template' }>
>

/** The deepest a component may be embedded, counted along `$ref` edges (§4.3). */
const MAX_DEPTH = 5

/**
 * What the analysis can say, which is three things rather than two.
 *
 * `null` is "not decided yet": a bare `$ref` this schema is made of has not
 * been fetched, so whether a form can be drawn is a question about a body that
 * is still in flight. Answering "no" there would put a sentence on screen
 * blaming the schema for a round trip, and then take it back.
 */
export type Analysis =
  { simple: true; fields: FieldSpec[] } | { simple: false; reason: string } | { simple: null }

/**
 * The one way out of the walk below, carrying the sentence to show for it.
 *
 * An exception rather than a result type threaded through every branch: the
 * walk is a dozen small checks and every one of them has the same two answers,
 * so the alternative is `if (!ok) return it` on each line and one wrong `return`
 * away from a form generated out of a schema that was refused.
 */
class NotSimple extends Error {
  constructor(readonly reason: string) {
    super(reason)
  }
}

/** The other way out: the closure is not complete, so there is no answer yet. */
class Pending extends Error {}

/**
 * Whether a form can be generated from this schema, and what it should hold.
 *
 * `refs` is the closure the editor already loaded to validate against — every
 * schema this one reaches by bare `$ref`, by name. A reference is *inlined*
 * rather than followed at render time, to the depth §4.3 allows: that keeps
 * "what the form can edit" a question about shape rather than about how deep
 * somebody's composition happens to go.
 */
export function analyseSchema(schema: unknown, refs: Record<string, unknown> = {}): Analysis {
  try {
    return { simple: true, fields: readObject(schema, refs, [], true) }
  } catch (error) {
    if (error instanceof Pending) return { simple: null }
    if (error instanceof NotSimple) return { simple: false, reason: error.reason }
    throw error
  }
}

/**
 * The fields of an object schema, with `path` the components already entered.
 *
 * `path` is one value doing two jobs, because they are the same question asked
 * twice: its *length* is how many `$ref` edges have been crossed (§4.3's
 * depth), and its *membership* is whether this component is already on the way
 * down (§4.3's cycle). Two counters would be two places for a `page` inside a
 * `page` inside a `page` to be measured differently.
 */
function readObject(
  schema: unknown,
  refs: Record<string, unknown>,
  path: string[],
  isRoot: boolean,
): FieldSpec[] {
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) {
    // The sentence depends on where the walk is: at the very top it is the
    // whole schema that is the wrong shape, and anywhere below one property is.
    throw new NotSimple(isRoot && path.length === 0 ? REASONS.root : REASONS.unsupported)
  }
  refuseComposition(schema)
  refuseOpenProperties(schema)
  refuseUnknown(schema, 'object')
  refuseExtension(schema, isRoot ? ROOT_EXTENSION : PROPERTY_EXTENSION)
  const properties = schema.properties
  if (RESERVED in properties) throw new NotSimple(REASONS.reservedComponent)
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : [])

  return orderedNames(schema, properties).map((name) =>
    readField(name, properties[name], required.has(name), refs, path),
  )
}

/**
 * The property names in display order: `x-quillet.order` where it is written,
 * insertion order where it is not (§2.2).
 *
 * A partial or wrong `order` is not an error here. Meta-validation refuses one
 * (§8.1) and this is the reader: a schema saved before the keyword existed has
 * none, and one hand-edited to name eight of nine fields should still draw all
 * nine rather than lose one silently. So the listed names come first in the
 * order they are listed, and anything unlisted follows in key position.
 */
export function orderedNames(
  schema: Record<string, unknown>,
  properties: Record<string, unknown>,
): string[] {
  const order = extensionOf(schema).order
  const keys = Object.keys(properties)
  if (!Array.isArray(order)) return keys
  const listed = order.filter(
    (name): name is string => typeof name === 'string' && name in properties,
  )
  const seen = new Set(listed)
  return [...listed, ...keys.filter((name) => !seen.has(name))]
}

/** One property, as the control that can hold it. */
function readField(
  name: string,
  property: unknown,
  required: boolean,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  if (!isObject(property)) throw new NotSimple(REASONS.unsupported)
  if (name === RESERVED) throw new NotSimple(REASONS.reservedComponent)

  const named: Named = {
    name,
    label: labelOf(name, property),
    help: helpOf(property),
    required,
    translatable: extensionOf(property).translatable !== false,
    role: roleOf(property),
  }

  // A bare `$ref` is an embedded component: the one reference that has to be
  // fetched, and the one edge the depth and cycle rules are counted along.
  if ('$ref' in property) {
    refuseUnknown(property, 'reference')
    const component = bareRefNames({ $ref: property.$ref })[0]
    if (component === undefined) throw new NotSimple(REASONS.composed)
    return { ...named, kind: 'component', component, fields: enter(component, refs, path) }
  }

  refuseComposition(property)

  if (property.type === 'array') return readArray(named, property, refs, path)
  if (property.type === 'object') return readObjectProperty(named, property, refs, path)

  const primitive = readLeaf(property)
  return { ...named, ...primitive }
}

/** An array: a block list when its `items` is a `oneOf`, else a list. */
function readArray(
  named: Named,
  property: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  refuseUnknown(property, 'array')
  refuseExtension(property, PROPERTY_EXTENSION)
  const items = property.items
  if (isObject(items) && 'oneOf' in items) {
    return {
      ...named,
      kind: 'blocks',
      blocks: readBlocks(items, refs, path),
      minItems: numberOr(property.minItems),
      maxItems: numberOr(property.maxItems),
    }
  }
  return {
    ...named,
    kind: 'array',
    items: readItems(items),
    minItems: numberOr(property.minItems),
    maxItems: numberOr(property.maxItems),
    uniqueItems: property.uniqueItems === true ? true : undefined,
    default: Array.isArray(property.default) ? property.default : undefined,
  }
}

/** The allowed components of a block list: bare `$ref`s and nothing else. */
function readBlocks(
  items: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): BlockSpec[] {
  // Exactly `{ oneOf: [...] }`: an `items` that also carries `type` or bounds
  // of its own is describing something this cannot draw.
  if (Object.keys(items).length !== 1 || !Array.isArray(items.oneOf)) {
    throw new NotSimple(REASONS.blockListItems)
  }
  if (items.oneOf.length === 0) throw new NotSimple(REASONS.blockListItems)
  return items.oneOf.map((entry) => {
    if (!isObject(entry) || Object.keys(entry).length !== 1 || !('$ref' in entry)) {
      throw new NotSimple(REASONS.blockListItems)
    }
    const component = bareRefNames({ $ref: entry.$ref })[0]
    if (component === undefined) throw new NotSimple(REASONS.blockListItems)
    return {
      component,
      label: titleOf(component, refs[component]),
      fields: enter(component, refs, path),
    }
  })
}

/** An object property: a reference, a media, link or plural widget, or a group. */
function readObjectProperty(
  named: Named,
  property: Record<string, unknown>,
  refs: Record<string, unknown>,
  path: string[],
): FieldSpec {
  const extension = extensionOf(property)
  const ref = typeof extension.ref === 'string' ? extension.ref : undefined
  const media = mediaWidgetOf(property)
  const isLink = extension.widget === 'link'
  const isPlural = extension.widget === 'plural'
  // A property is one of the four, never two: the API refuses that schema
  // outright (§8.2), and a form that drew one of them would be picking which
  // half of it to believe.
  if ([ref !== undefined, media !== undefined, isLink, isPlural].filter(Boolean).length > 1) {
    throw new NotSimple(REASONS.unsupported)
  }
  if (ref !== undefined) {
    refuseUnknown(property, 'ref')
    refuseExtension(property, PROPERTY_EXTENSION)
    return { ...named, kind: 'ref', target: ref }
  }
  if (media !== undefined) {
    refuseUnknown(property, 'asset')
    refuseExtension(property, PROPERTY_EXTENSION)
    return {
      ...named,
      kind: 'asset',
      media,
      accept: stringList(extension.accept),
      maxBytes: numberOr(extension.maxBytes),
    }
  }
  if (isLink) {
    refuseUnknown(property, 'link')
    refuseExtension(property, PROPERTY_EXTENSION)
    return { ...named, kind: 'link' }
  }
  if (isPlural) {
    refuseUnknown(property, 'plural')
    refuseExtension(property, PLACEHOLDER_EXTENSION)
    return { ...named, kind: 'plural', placeholders: stringList(extension.placeholders) ?? [] }
  }
  // A group. One inline level: its own properties must all be leaves, and a
  // group inside a group is what embedding exists for.
  return {
    ...named,
    kind: 'group',
    fields: leaves(readObject(property, refs, path, false)),
  }
}

/**
 * The fields of the component `name`, one `$ref` edge further down.
 *
 * Both of §4.3's bounds live here because both are properties of the edge
 * rather than of either end: the depth is how many edges have been crossed to
 * get here, and the cycle is whether this component is one of the ones crossed
 * to get here. A schema that trips either is refused with the sentence that
 * names it, and the cycle's names the component that closes the loop — which is
 * the one somebody has to change.
 */
function enter(name: string, refs: Record<string, unknown>, path: string[]): FieldSpec[] {
  if (path.includes(name)) throw new NotSimple(REASONS.cycle(name))
  if (path.length + 1 > MAX_DEPTH) throw new NotSimple(REASONS.tooDeep)
  // Not there at all, or there and still loading — the two shapes the closure
  // passes through on its way to being whole (`useDocumentSchema` adds the key
  // the moment it discovers the name, with the body `undefined` until it
  // lands). Neither is a verdict about the schema.
  if (!(name in refs) || refs[name] === undefined) throw new Pending()
  const target = refs[name]
  if (!isObject(target)) throw new NotSimple(REASONS.composed)
  return readObject(target, refs, [...path, name], true)
}

/**
 * The same fields, having checked that none of them holds fields of its own.
 *
 * A group is one inline level and no more: a group inside a group is the
 * nesting embedding exists for, and a component or a block list inside one is
 * a composition with nowhere to sit. Two sentences rather than one, because
 * they are two different fixes — flatten the object, or embed the component.
 */
function leaves(fields: FieldSpec[]): LeafSpec[] {
  for (const field of fields) {
    if (field.kind === 'group') throw new NotSimple(REASONS.deepObject)
    if (field.kind === 'component' || field.kind === 'blocks') {
      throw new NotSimple(REASONS.composed)
    }
  }
  return fields as LeafSpec[]
}

/** What a list holds. One of the three primitives, and nothing else. */
function readItems(items: unknown): PrimitiveSpec {
  if (!isObject(items)) throw new NotSimple(REASONS.unsupported)
  refuseComposition(items)
  if (items.type === 'object' || '$ref' in items) throw new NotSimple(REASONS.arrayOfObjects)
  const leaf = readLeaf(items, true)
  // A list of rich text or of code is a shape §3.5 has no chip for: the
  // primitives are what fit in one row of a list.
  if (leaf.kind !== 'string' && leaf.kind !== 'number' && leaf.kind !== 'boolean') {
    throw new NotSimple(REASONS.unsupported)
  }
  return leaf
}

/**
 * A string, a number or a boolean — or the three string widgets that are kinds.
 *
 * `richtext`, `code` and `template` are returned as their own kinds rather than as a
 * `widget` on a string, which is what keeps a renderer from reading an `enum`
 * off an HTML body (see `field-spec.ts`). `item` is a list's item, which takes
 * no `pattern`.
 */
function readLeaf(schema: Record<string, unknown>, item = false): LeafBody {
  // A closed list is a select, and only a string field has one here. Dropping
  // it silently would draw a free box for a constraint the schema will refuse,
  // which is the one failure mode the whole rule exists to prevent.
  if ('enum' in schema && schema.type !== 'string') throw new NotSimple(REASONS.unsupported)
  if (schema.type === 'string') {
    const widget = extensionOf(schema).widget
    // The media widgets describe a property that holds `{ "$asset": id }` and
    // a link one that holds `{ href }`, both of which are objects. The API says
    // the same thing with its reworded REF_NEEDS_OBJECT, and a text box drawn
    // here would accept exactly what the server then refuses on every save.
    if (mediaWidgetOf(schema) !== undefined || widget === 'link' || widget === 'plural') {
      throw new NotSimple(REASONS.unsupported)
    }
    if (widget === 'template') {
      refuseUnknown(schema, 'text')
      refuseExtension(schema, PLACEHOLDER_EXTENSION)
      return {
        kind: 'template',
        placeholders: stringList(extensionOf(schema).placeholders) ?? [],
        minLength: numberOr(schema.minLength),
        maxLength: numberOr(schema.maxLength),
        default: typeof schema.default === 'string' ? schema.default : undefined,
      }
    }
    // A plain text field takes a `pattern`; rich text, code and a list's item
    // do not, because nothing says a mismatch under them.
    const plain = !item && widget !== 'richtext' && widget !== 'code'
    refuseUnknown(schema, plain ? 'text' : 'string')
    refuseExtension(schema, PROPERTY_EXTENSION)
    if (widget === 'richtext') {
      return { kind: 'richtext', maxLength: numberOr(schema.maxLength) }
    }
    if (widget === 'code') {
      const language = extensionOf(schema).language
      if (!CODE_LANGUAGES.includes(language as CodeLanguage)) {
        throw new NotSimple(REASONS.codeNeedsLanguage)
      }
      return {
        kind: 'code',
        language: language as CodeLanguage,
        maxLength: numberOr(schema.maxLength),
      }
    }
    return {
      kind: 'string',
      enum: stringList(schema.enum),
      format: readFormat(schema.format),
      widget: widget === 'textarea' || widget === 'markdown' ? widget : undefined,
      minLength: numberOr(schema.minLength),
      maxLength: numberOr(schema.maxLength),
      default: typeof schema.default === 'string' ? schema.default : undefined,
    }
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    refuseUnknown(schema, 'number')
    refuseExtension(schema, PROPERTY_EXTENSION)
    return {
      kind: 'number',
      integer: schema.type === 'integer',
      minimum: numberOr(schema.minimum),
      maximum: numberOr(schema.maximum),
      default: typeof schema.default === 'number' ? schema.default : undefined,
    }
  }
  if (schema.type === 'boolean') {
    refuseUnknown(schema, 'boolean')
    refuseExtension(schema, PROPERTY_EXTENSION)
    return {
      kind: 'boolean',
      default: typeof schema.default === 'boolean' ? schema.default : undefined,
    }
  }
  throw new NotSimple(REASONS.unsupported)
}

/**
 * One of the four, or nothing at all — and never a fifth.
 *
 * The API's own allow-list is wider (`time`, `uuid`), and a `format` this has
 * no control for is a constraint a plain box would accept and the server would
 * refuse — the one failure mode the whole rule exists to prevent.
 */
function readFormat(value: unknown): StringFormat | undefined {
  if (value === undefined) return undefined
  if (value === 'date' || value === 'date-time' || value === 'uri' || value === 'email') {
    return value
  }
  throw new NotSimple(REASONS.badFormat)
}

/**
 * The keywords whose whole point is that a value depends on another value.
 *
 * Refused wherever a schema is read rather than only at the root: a `oneOf`
 * three properties down is exactly as undrawable as one at the top, and it is
 * the *reason* that has to be right for the person reading it.
 */
function refuseComposition(schema: Record<string, unknown>): void {
  if ('oneOf' in schema || 'anyOf' in schema || 'allOf' in schema) {
    throw new NotSimple(REASONS.composition)
  }
  // `then` and `else` without the `if` they belong to as well: they are inert
  // to a validator and they are still somebody describing a conditional, so
  // the sentence about conditionals is the true one.
  if ('const' in schema || 'if' in schema || 'then' in schema || 'else' in schema) {
    throw new NotSimple(REASONS.conditional)
  }
}

/**
 * Everything this node carries has to be a keyword the form can draw.
 *
 * The *first* unrecognised keyword, in the order the schema was written: one
 * sentence, and the one about the line nearest the top is the one somebody can
 * act on first.
 */
function refuseUnknown(schema: Record<string, unknown>, kind: keyof typeof ALLOWED): void {
  const allowed = ALLOWED[kind]
  for (const keyword of Object.keys(schema)) {
    if (!allowed.has(keyword)) throw new NotSimple(unsupportedKeyword(keyword))
  }
}

/** Every `x-quillet` key on this node has to be one the rule reads. */
function refuseExtension(schema: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  for (const key of Object.keys(extensionOf(schema))) {
    if (!allowed.has(key)) throw new NotSimple(REASONS.extension(key))
  }
}

/**
 * An object may say nothing about extra properties, or refuse them outright.
 *
 * Anything else is a document with fields the form does not know exist, and a
 * form that rendered only what it knew would delete them on the first save.
 */
function refuseOpenProperties(schema: Record<string, unknown>): void {
  if ('patternProperties' in schema) throw new NotSimple(REASONS.openProperties)
  if ('additionalProperties' in schema && schema.additionalProperties !== false) {
    throw new NotSimple(REASONS.openProperties)
  }
}

/**
 * Which of the media widgets a property asked for, if any.
 *
 * All three of them — the API's `FILE_WIDGETS` is `image`, `video`, `file`,
 * and a widget this did not recognise was not merely a field left undrawn: it
 * fell past the asset branch into the object branch, hit `deepObject` or
 * `unsupported`, and threw `NotSimple` for the *whole* schema. One property
 * nobody had filled in yet therefore disabled the Form tab and took every
 * unrelated field with it.
 */
function mediaWidgetOf(schema: Record<string, unknown>): FileWidget | undefined {
  const widget = extensionOf(schema).widget
  return FILE_WIDGETS.includes(widget as FileWidget) ? (widget as FileWidget) : undefined
}

/** A list of allowed values, or nothing — and never a half-readable one. */
function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  // An enum of numbers is a closed list a select could hold and a string could
  // not put back: refused rather than drawn as text somebody would have to
  // retype exactly.
  if (!value.every((entry) => typeof entry === 'string')) throw new NotSimple(REASONS.unsupported)
  return value
}

function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}
