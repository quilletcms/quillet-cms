import { isObject } from '../json-schema-problems'
import { FILE_WIDGETS, type FileWidget } from '../mime'
import { bareRefNames } from '../schema-refs'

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
 * `not`, `dependentSchemas`, `propertyNames`, a `pattern` no control here
 * honours, a keyword a future draft adds — refuses. An allow-list is the only
 * shape of this check that stays true as JSON Schema grows: a deny-list is
 * wrong the day somebody writes a keyword nobody thought to list, and wrong
 * silently, by drawing a form that cannot express the constraint.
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
  /** Everything with no sentence of its own: a type no control here can hold. */
  unsupported: 'This schema has a field the form cannot edit yet.',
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
 * bare `$ref`, a reference by `x-quillet.ref`, and the four kinds of leaf. The
 * bounds are per kind on purpose: `minLength` on a number and `minimum` on a
 * string are both constraints no control here honours, so both refuse rather
 * than being quietly ignored.
 *
 * `additionalProperties` is on the object list as a *name*; that it may only be
 * `false` is `refuseOpenProperties`'s business, which has the better sentence
 * for the other case. `pattern` is on no list: the form draws a plain box for a
 * string, and a box that accepts what the schema will refuse is the failure this
 * whole module exists to prevent.
 */
const ALLOWED: Record<string, ReadonlySet<string>> = {
  object: new Set([...ANNOTATIONS, 'type', 'properties', 'required', 'additionalProperties']),
  reference: new Set([...ANNOTATIONS, '$ref']),
  ref: new Set([...ANNOTATIONS, 'type']),
  asset: new Set([...ANNOTATIONS, 'type']),
  string: new Set([...ANNOTATIONS, 'type', 'enum', 'format', 'minLength', 'maxLength']),
  number: new Set([...ANNOTATIONS, 'type', 'minimum', 'maximum']),
  boolean: new Set([...ANNOTATIONS, 'type']),
  array: new Set([...ANNOTATIONS, 'type', 'items', 'minItems', 'maxItems', 'uniqueItems']),
}

/** The three kinds that fit in one control — and so in one chip of a list. */
export type PrimitiveSpec =
  | { kind: 'string'; enum?: string[]; format?: string; minLength?: number; maxLength?: number }
  | { kind: 'number'; integer: boolean; minimum?: number; maximum?: number }
  | { kind: 'boolean' }

/** What every field carries, whatever its kind. */
interface Named {
  /** The property name, which is also how a value is read out of the body. */
  name: string
  /** `x-quillet.label`, then `title`, then the property name itself. */
  label: string
  /** `x-quillet.help`, then `description`. */
  help?: string
  required: boolean
}

/** A field with no field inside it. What a one-level object may be made of. */
export type LeafSpec = Named &
  (
    | (Extract<PrimitiveSpec, { kind: 'string' }> & { widget?: 'textarea' | 'markdown' })
    | Extract<PrimitiveSpec, { kind: 'number' }>
    | Extract<PrimitiveSpec, { kind: 'boolean' }>
    | { kind: 'array'; items: PrimitiveSpec }
    /** A pointer at another document: `x-quillet.ref`, `'*'` for any of them. */
    | { kind: 'ref'; target: string }
    /** A file of the project's, chosen by the picker: `x-quillet.widget:
     * image | video | file`, with the bounds the schema set on it (file
     * storage §8.2, widened by the component builder's §8.1). */
    | { kind: 'asset'; widget: FileWidget; accept?: string[]; maxBytes?: number }
  )

/** One level of nesting and no more, which is a `<fieldset>` and its legend. */
export type ObjectSpec = Named & { kind: 'object'; fields: LeafSpec[] }

export type FieldSpec = LeafSpec | ObjectSpec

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
 * rather than followed at render time, and only where the result still fits in
 * one level: that keeps "what the form can edit" a question about shape rather
 * than about how deep somebody's composition happens to go.
 */
export function analyseSchema(schema: unknown, refs: Record<string, unknown> = {}): Analysis {
  try {
    return { simple: true, fields: readObject(schema, refs, 0) }
  } catch (error) {
    if (error instanceof Pending) return { simple: null }
    if (error instanceof NotSimple) return { simple: false, reason: error.reason }
    throw error
  }
}

/**
 * The fields of an object schema, at `depth` levels below the root.
 *
 * The root is depth 0 and may hold objects; a property object is depth 1 and
 * may hold anything but another object. One function for both because they are
 * the same rules with one line's difference, and two would be two places for
 * `additionalProperties` to be forgotten.
 */
function readObject(schema: unknown, refs: Record<string, unknown>, depth: number): FieldSpec[] {
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) {
    // The sentence depends on where the walk is: at the top it is the whole
    // schema that is the wrong shape, and below it one property that is.
    throw new NotSimple(depth === 0 ? REASONS.root : REASONS.unsupported)
  }
  refuseComposition(schema)
  refuseOpenProperties(schema)
  refuseUnknown(schema, 'object')
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : [])

  return Object.entries(schema.properties).map(([name, property]) =>
    readField(name, property, required.has(name), refs, depth),
  )
}

/** One property, as the control that can hold it. */
function readField(
  name: string,
  property: unknown,
  required: boolean,
  refs: Record<string, unknown>,
  depth: number,
): FieldSpec {
  if (!isObject(property)) throw new NotSimple(REASONS.unsupported)
  refuseComposition(property)

  const named: Named = { name, label: labelOf(name, property), help: helpOf(property), required }

  // A bare `$ref` is how one Quillet schema composes another, and the only
  // reference that has to be fetched. Inlined where the result still fits —
  // anything else is a composition a form has nowhere to put.
  if ('$ref' in property) {
    refuseUnknown(property, 'reference')
    return { ...named, kind: 'object', fields: inline(property.$ref, refs, depth) }
  }

  if (property.type === 'object') {
    const ref = refOf(property)
    const widget = assetWidgetOf(property)
    // A property is a reference or a file, never both: the API refuses that
    // schema outright (§8.2), and a form that drew one of the two would be
    // picking which half of it to believe.
    if (ref !== undefined && widget !== undefined) throw new NotSimple(REASONS.unsupported)
    if (ref !== undefined) {
      refuseUnknown(property, 'ref')
      return { ...named, kind: 'ref', target: ref }
    }
    if (widget !== undefined) {
      refuseUnknown(property, 'asset')
      const x = extension(property)
      return {
        ...named,
        kind: 'asset',
        widget,
        accept: stringList(x.accept),
        maxBytes: numberOr(x.maxBytes),
      }
    }
    if (depth > 0) throw new NotSimple(REASONS.deepObject)
    return { ...named, kind: 'object', fields: leaves(readObject(property, refs, depth + 1)) }
  }

  if (property.type === 'array') {
    refuseUnknown(property, 'array')
    return { ...named, kind: 'array', items: readItems(property.items) }
  }

  const primitive = readPrimitive(property)
  return primitive.kind === 'string'
    ? { ...named, ...primitive, widget: widgetOf(property) }
    : { ...named, ...primitive }
}

/**
 * A referenced schema's fields, in place of the property naming it.
 *
 * Only a name, only one level down, and only when the closure actually carries
 * it: everything else is the composition this cannot draw, and says so in the
 * one sentence that is true of all of them — the person's fix is the same
 * either way, which is to use the JSON view.
 */
function inline(ref: unknown, refs: Record<string, unknown>, depth: number): LeafSpec[] {
  if (depth > 0) throw new NotSimple(REASONS.composed)
  // Through `bareRefNames` rather than a pattern of its own, so "a name the
  // closure will supply" means exactly what it means to the hook that fetches
  // the closure. A pointer — `#/$defs/…` — is not one, and never will be.
  const name = bareRefNames({ $ref: ref })[0]
  if (name === undefined) throw new NotSimple(REASONS.composed)
  // Not there at all, or there and still loading — the two shapes the closure
  // passes through on its way to being whole (`useDocumentSchema` adds the key
  // the moment it discovers the name, with the body `undefined` until it
  // lands). Neither is a verdict about the schema.
  if (!(name in refs) || refs[name] === undefined) throw new Pending()
  const target = refs[name]
  if (!isObject(target)) throw new NotSimple(REASONS.composed)
  try {
    return leaves(readObject(target, refs, depth + 1))
  } catch (error) {
    // A reference of its own that has not arrived is still not an answer.
    if (error instanceof Pending) throw error
    // Whatever the referenced schema's own trouble was, from here it is one
    // fact: this schema is made of another one that a form cannot draw.
    throw new NotSimple(REASONS.composed)
  }
}

/** The same fields, having checked that none of them is an object. */
function leaves(fields: FieldSpec[]): LeafSpec[] {
  for (const field of fields) if (field.kind === 'object') throw new NotSimple(REASONS.deepObject)
  return fields as LeafSpec[]
}

/** What a list holds. One of the three primitives, and nothing else. */
function readItems(items: unknown): PrimitiveSpec {
  if (!isObject(items)) throw new NotSimple(REASONS.unsupported)
  refuseComposition(items)
  if (items.type === 'object' || '$ref' in items) throw new NotSimple(REASONS.arrayOfObjects)
  return readPrimitive(items)
}

/** A string, a number or a boolean, with the bounds a control can honour. */
function readPrimitive(schema: Record<string, unknown>): PrimitiveSpec {
  // A closed list is a select, and only a string field has one here. Dropping
  // it silently would draw a free box for a constraint the schema will refuse,
  // which is the one failure mode the whole rule exists to prevent.
  if ('enum' in schema && schema.type !== 'string') throw new NotSimple(REASONS.unsupported)
  if (schema.type === 'string') {
    // The file widgets describe a property that holds `{ "$asset": id }`,
    // which is an object. The API says the same thing with its reworded
    // REF_NEEDS_OBJECT, and a text box drawn here would accept exactly what
    // the server then refuses on every save.
    if (assetWidgetOf(schema) !== undefined) throw new NotSimple(REASONS.unsupported)
    refuseUnknown(schema, 'string')
    return {
      kind: 'string',
      enum: stringList(schema.enum),
      format: typeof schema.format === 'string' ? schema.format : undefined,
      minLength: numberOr(schema.minLength),
      maxLength: numberOr(schema.maxLength),
    }
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    refuseUnknown(schema, 'number')
    return {
      kind: 'number',
      integer: schema.type === 'integer',
      minimum: numberOr(schema.minimum),
      maximum: numberOr(schema.maximum),
    }
  }
  if (schema.type === 'boolean') {
    refuseUnknown(schema, 'boolean')
    return { kind: 'boolean' }
  }
  throw new NotSimple(REASONS.unsupported)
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

/** `x-quillet`, where a schema carries one. */
function extension(schema: Record<string, unknown>): Record<string, unknown> {
  const x = schema['x-quillet']
  return isObject(x) ? x : {}
}

function refOf(schema: Record<string, unknown>): string | undefined {
  const ref = extension(schema).ref
  return typeof ref === 'string' ? ref : undefined
}

/**
 * Which of the file widgets a property asked for, if any.
 *
 * All three of them — the API's `FILE_WIDGETS` is `image`, `video`, `file`,
 * and a widget this did not recognise was not merely a field left undrawn: it
 * fell past the asset branch into the object branch, hit `deepObject` or
 * `unsupported`, and threw `NotSimple` for the *whole* schema. One property
 * nobody had filled in yet therefore disabled the Form tab and took every
 * unrelated field with it.
 */
function assetWidgetOf(schema: Record<string, unknown>): FileWidget | undefined {
  const widget = extension(schema).widget
  return FILE_WIDGETS.includes(widget as FileWidget) ? (widget as FileWidget) : undefined
}

function widgetOf(schema: Record<string, unknown>): 'textarea' | 'markdown' | undefined {
  const widget = extension(schema).widget
  return widget === 'textarea' || widget === 'markdown' ? widget : undefined
}

/**
 * What the field is called: the schema's own label, the title it would show in
 * any other tool, and failing both the property name — which is at least what
 * the JSON view calls it.
 */
function labelOf(name: string, schema: Record<string, unknown>): string {
  const label = extension(schema).label
  if (typeof label === 'string' && label !== '') return label
  return typeof schema.title === 'string' && schema.title !== '' ? schema.title : name
}

function helpOf(schema: Record<string, unknown>): string | undefined {
  const help = extension(schema).help
  if (typeof help === 'string' && help !== '') return help
  return typeof schema.description === 'string' && schema.description !== ''
    ? schema.description
    : undefined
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
