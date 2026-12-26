import { compile } from 'json-schema-to-typescript'
import type { DocumentType } from '../documents/folder-settings'
import { type LakeTreeEntry, lakeTree } from '../documents/lake-tree'
import { COMPONENT_KEY, withComponent } from './composition'
import { referenceNameOf } from './references'
import { SCHEMA_NAME_PATTERN, typeNameOf } from './schema-key'
import { branchNamesOf } from './schema-paths'
import { forEachSchemaNode } from './schema-walk'

/** One schema of an environment, as the generator wants it. */
export type SchemaBody = { name: string; content: Record<string, unknown> }

/**
 * One data lake of an environment, as the generator wants it: its fields in
 * stored order, each with the type of the copy it points at (`null` when no
 * live row holds that key) and the component in force for that copy.
 * `fields[].name` is the field's path, such as `errors.card-declined`.
 */
export type LakeTypeInput = {
  name: string
  fields: { name: string; type: DocumentType | null; schema: string | null }[]
}

/** Which project and environment a generated file says it came from. */
export type TypesOrigin = { project: string; env: string }

/**
 * A schema the generator could not turn into a type, and the tool's own words.
 *
 * Named rather than a bare `Error` because the route reports it as a 422 on the
 * schema (§7's rule for a schema that will not compile: the failure belongs to
 * the schema's author, not to whoever asked for the file), and to do that it
 * has to know *which* schema — which is the whole reason `blame` below exists.
 */
export class TypeGenerationError extends Error {
  constructor(
    readonly schema: string,
    readonly reason: string,
  ) {
    super(`Could not generate a type for "${schema}": ${reason}`)
    this.name = 'TypeGenerationError'
  }
}

/**
 * The interface every schema in the environment is gathered into, and the one
 * declaration the generator emits that this file replaces by hand.
 */
const ROOT = 'Schemas'

/**
 * The interface every data lake is gathered into, after `Schemas`.
 *
 * A reserved schema name, but not one every environment could have reserved:
 * a `lakes` component saved before the rule keeps its type name, and the map
 * takes the next one free instead — the same numbering the generator gives
 * any other name that is already claimed.
 */
const LAKES = 'Lakes'

/**
 * The version of the text this generator writes, folded into the types route's
 * ETag; bumped whenever the emitted text changes for unchanged inputs, so a
 * client holding the old file is never answered 304 after an upgrade.
 *
 * `2` is the file that ends in a `Lakes` map; the file before it had none.
 * `3` types a `widget: plural` property as `Plural`, where `2` wrote the
 * object the schema describes.
 */
export const TYPES_FORMAT_VERSION = 3

/** The reference type every `x-quillet.ref` property is written in terms of. */
const REF = 'export type Ref<T> = { $ref: string } | T'

/**
 * The link type every `widget: link` property is written in terms of.
 *
 * A union rather than one object with two optional fields, because the rule is
 * "exactly one of the two" (§8.4) and `ref?: never` is what makes a consumer
 * that sets both fail to compile rather than fail on save. `link` is a reserved
 * schema name, so nothing can shadow it.
 */
const LINK = `export type Link =
  | { label?: string; href: string; ref?: never }
  | { label?: string; ref: string; href?: never }`

/**
 * The name of the type every `widget: plural` property is written in terms of.
 *
 * A reserved schema name, but reserved late, like `Lakes`: a `plural`
 * component saved before the rule keeps its type name, and this declaration
 * takes the next one free instead (`reservedNames`).
 */
const PLURAL = 'Plural'

/**
 * The type every `widget: plural` property is written in terms of, under the
 * name `reservedNames` chose for it.
 *
 * One optional field per CLDR plural form and `other` required, because every
 * locale has `other` and which of the rest a body holds depends on the locale
 * it was written in.
 */
const pluralType = (name: string): string =>
  `export type ${name} = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string }`

/**
 * The two names a media property is written in terms of (file storage §8.4).
 *
 * The same duality `Ref<T>` has, and declared the same way: a body *stores*
 * `{ "$asset": "<id>" }` and delivery puts the file's own fields there, so a
 * site typed against one of the two would be wrong on the other surface. The
 * fields are `InlinedAsset`'s — what a page needs to draw an `<img>` and
 * nothing that describes the upload — with the nullable ones nullable, because
 * an SVG has no width and an animated GIF has no variants.
 *
 * Worded here rather than imported from the file-storage slice, which owns the
 * shape: the two are kept identical by that spec's §8.4, and a `.d.ts` cannot
 * import a type from the API it describes.
 */
const RESOLVED_ASSET = `export interface ResolvedAsset {
  id: string
  url: string
  name: string
  mime: string
  size: number
  width: number | null
  height: number | null
  alt: string | null
  caption: string | null
  decorative: boolean
  variants: { widths: number[]; formats: string[] } | null
}`

/**
 * The stored half carries this use's own description: `alt` absent inherits the
 * file's, `alt: ""` is an explicit empty, and `decorative: true` announces
 * nothing whatever `alt` holds. Optional, so every `{ "$asset": "<id>" }` a
 * site already writes still compiles.
 */
const ASSET = `export type Asset =
  | { $asset: string; alt?: string; caption?: string; decorative?: boolean }
  | ResolvedAsset`

/**
 * The declaration a property's widget is written in terms of, if any.
 *
 * The single answer to "does this property have a type of its own already",
 * read twice: once to decide whether the declaration goes in the file at all,
 * and once to hand the tool the answer instead of the object the author wrote.
 * `richtext`, `code`, `textarea` and `markdown` are absent on purpose — they
 * describe an editor for a string, and a string is what they are (§8.7).
 */
const DECLARED_BY_WIDGET: Record<string, string | undefined> = {
  link: 'Link',
  plural: PLURAL,
  image: 'Asset',
  video: 'Asset',
  file: 'Asset',
}

/**
 * What the tool is told, and why each of them.
 *
 * `bannerComment: ''` because the header is ours (§5) and names the project.
 * `additionalProperties: false` is what a schema that says nothing either way
 * is taken to mean: the tool's own default is to add an index signature to
 * every such object, which would type a typo as a legal field everywhere. A
 * schema that asks for one in writing — `additionalProperties: true` — still
 * gets it, and `strictIndexSignatures` is what makes that one honest under the
 * `strictNullChecks` every consumer of a `.d.ts` has on: a key that is not
 * there reads as `undefined` rather than as the value type.
 * `declareExternallyReferenced` is what makes one compile emit every schema
 * rather than only the root.
 * No external resolution, ever: a `$ref` to a URL is refused on save (§2.1) and
 * dropped by `prepare` below, and this is the second lock — an unauthenticated
 * fetch made by the API on behalf of a schema's author is not a thing this
 * route should be able to do at all.
 */
const OPTIONS = {
  bannerComment: '',
  additionalProperties: false,
  declareExternallyReferenced: true,
  strictIndexSignatures: true,
  $refOptions: { resolve: { external: false } },
  // The repo's own prettier settings, which are also what §5 shows: the file is
  // read by a person and diffed in their repository, so it wants one stable
  // style rather than the tool's defaults.
  style: { semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' as const },
}

/** The schema object the tool accepts, without importing its type dependency. */
type CompilerSchema = Parameters<typeof compile>[0]

/**
 * Every schema of one environment as one TypeScript module.
 *
 * One compile of one wrapper rather than one compile per schema, and that is
 * the whole design: the schemas of an environment reference each other by bare
 * name, and separate compiles would either emit a private copy of `Cta` into
 * every file that mentions it or emit none at all. Gathering them under one
 * root's `$defs` turns "the environment's schemas" into a single document the
 * tool can resolve internally — which also makes the output deterministic,
 * because nothing is resolved over a network and the order is the order this
 * function sorts the names into.
 *
 * The root interface the tool emits for the wrapper is thrown away and written
 * again at the end. It is nearly right already, but "nearly" is not something a
 * generated file can be: the map is the part consumers index into by schema
 * name, and it is worth spelling out rather than inheriting whatever the tool
 * decides to do with a property called `faq-item` next major version.
 */
export async function generateTypes(
  schemas: readonly SchemaBody[],
  origin: TypesOrigin,
  lakes: readonly LakeTypeInput[] = [],
): Promise<string> {
  // UTF-16 code units, like everything else that has to be reproducible here:
  // `localeCompare` orders differently on differently configured machines, and
  // the ETag of this file is computed from the same order.
  const sorted = [...schemas].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const names = new Set(sorted.map((schema) => schema.name))

  // Only what something in this environment is written in terms of: a file
  // that declared `Link` for a project with no link field would be three lines
  // of noise in every consumer's repository, and the empty environment's answer
  // is asserted byte for byte.
  const declared = declarationsIn(sorted)
  const reserved = reservedNames(sorted)
  const sections = [
    header(origin),
    REF,
    ...(declared.has('Link') ? [LINK] : []),
    ...(declared.has(PLURAL) ? [pluralType(reserved.plural)] : []),
    ...(declared.has('Asset') ? [RESOLVED_ASSET, ASSET] : []),
    await interfaces(sorted, names, reserved),
    rootInterface(sorted),
    lakesInterface(reserved.lakes, lakes, names),
  ]
  return `${sections.filter((section) => section !== '').join('\n\n')}\n`
}

/**
 * Which of this file's own declarations the schemas actually use.
 *
 * One walk of the set rather than one per declaration, and through the same
 * `declarationFor` `rewrite` decides with — so a widget that is typed as
 * `Asset` can never be one the file forgot to declare `Asset` for.
 *
 * And nothing *below* a node `rewrite` replaces wholesale. A reference and a
 * widget are both "the property is the value": `rewrite` deletes every keyword
 * the author wrote beside them, so a `link` written under an `x-quillet.ref`
 * never reaches the emitted type and declaring `Link` for it would put an
 * interface in the file that nothing in the file mentions.
 */
function declarationsIn(schemas: readonly SchemaBody[]): Set<string> {
  const used = new Set<string>()
  for (const { content } of schemas) {
    const wiped: string[][] = []
    const below = (path: string[]): boolean =>
      wiped.some((at) => at.length < path.length && at.every((segment, i) => segment === path[i]))
    forEachSchemaNode(content, (node, path) => {
      if (below(path)) return
      if (referenceNameOf(node) !== null) {
        wiped.push(path)
        return
      }
      const declaration = declarationFor(node)
      if (declaration === null) return
      used.add(declaration)
      wiped.push(path)
    })
  }
  return used
}

/** The declaration this node's widget names, or `null` for anything else. */
function declarationFor(node: Record<string, unknown>): string | null {
  const keyword = node['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return null
  const widget = (keyword as { widget?: unknown }).widget
  if (typeof widget !== 'string') return null
  return DECLARED_BY_WIDGET[widget] ?? null
}

/** The line §5 opens the file with. */
function header({ project, env }: TypesOrigin): string {
  return `/** Generated by Quillet from project \`${project}\`, environment \`${env}\`. Do not edit. */`
}

/** Everything the tool emits for the schemas themselves, root declaration aside. */
async function interfaces(
  schemas: SchemaBody[],
  names: ReadonlySet<string>,
  reserved: ReservedNames,
): Promise<string> {
  if (schemas.length === 0) return ''

  let generated: string
  try {
    generated = await compile(wrap(schemas, names, reserved) as CompilerSchema, ROOT, OPTIONS)
  } catch (err) {
    throw await blame(schemas, names, err)
  }
  return generated.replace(ROOT_DECLARATION, '').trim()
}

/**
 * The tool's own declaration for the wrapper, wherever in the output it landed.
 *
 * Matched rather than sliced off the front: a schema written with `allOf`
 * produces a type *alias*, and the tool hoists those above the interfaces — so
 * the root is not reliably the first declaration. A closing brace in the first
 * column is the end of it, because everything nested is indented.
 */
const ROOT_DECLARATION = new RegExp(`^export interface ${ROOT} \\{(?:\\}|[\\s\\S]*?^\\})\\n`, 'm')

/** `reservedNames`' answer. */
interface ReservedNames {
  /** Every identifier claimed so far; each nested definition's name is added to it. */
  taken: Set<string>
  /** What the lakes map is called: `Lakes`, or `Lakes2` beside a `lakes` component. */
  lakes: string
  /** What the plural type is called: `Plural`, or `Plural2` beside a `plural` component. */
  plural: string
}

/**
 * Every name the file declares outside the tool's output, claimed before a
 * single schema is prepared, and the names the lakes map and the plural type
 * take among them.
 *
 * Claimed first because the tool names a declaration after the first thing
 * that asks for the name and numbers everything after it, so a name reserved
 * late is a name already taken. Every identifier the file declares for itself
 * is in it, whether or not this environment made it emit one: a subschema that
 * claimed `Link` from a set with no link field would be a name the next saved
 * schema collides with.
 *
 * The lakes map and the plural type are named in the same set as everything
 * else, after the schemas: both names were reserved after an environment could
 * already hold a component called `lakes` or `plural`, and that component keeps
 * the type name it always had. A nested definition titled after either — `lakes`'
 * own `$defs` entry `2` — is numbered past it rather than declared a second
 * time under the same name.
 */
function reservedNames(schemas: readonly SchemaBody[]): ReservedNames {
  const taken = new Set<string>([
    ROOT,
    'Ref',
    'Link',
    'Asset',
    'ResolvedAsset',
    ...schemas.map((schema) => typeNameOf(schema.name)),
  ])
  return { taken, lakes: unique(LAKES, taken), plural: unique(PLURAL, taken) }
}

/**
 * The one document the tool is given: every schema under `$defs`, and a root
 * that references each of them so none is unreachable.
 *
 * `required` lists every name so the map's properties are not optional — a
 * schema that exists is not a maybe. `reserved` is `reservedNames`' answer,
 * and every nested definition's name is added to its `taken`.
 */
function wrap(
  schemas: SchemaBody[],
  names: ReadonlySet<string>,
  reserved: ReservedNames = reservedNames(schemas),
): Record<string, unknown> {
  const $defs: Record<string, unknown> = {}
  const properties: Record<string, unknown> = {}
  for (const { name, content } of schemas) {
    $defs[name] = prepare(name, content, names, reserved)
    properties[name] = { $ref: pointerTo(name) }
  }
  return {
    title: ROOT,
    type: 'object',
    additionalProperties: false,
    properties,
    required: schemas.map((schema) => schema.name),
    $defs,
  }
}

/** Where a schema sits once it is a definition of the wrapper. */
function pointerTo(name: string): string {
  return `#/$defs/${name}`
}

/**
 * One schema, rewritten for its new home under the wrapper's `$defs`.
 *
 * Three rewrites, each of which is a fact about the move rather than a choice.
 * A `#/…` pointer resolved against the schema's own root and now has to resolve
 * against the wrapper's, so it gains the schema's prefix. A bare name was a
 * name only this API could look up and becomes an internal pointer. And an
 * `x-quillet.ref` property describes a *reference* — the body holds
 * `{ "$ref": "<key>" }` or, once delivery has inlined it, the target document
 * (§4) — which no JSON Schema keyword says, so it is handed to the tool as the
 * `Ref<T>` this file declares.
 *
 * The title is stamped last and unconditionally: it is what the tool names the
 * interface, and an author's own `title` — or an `$id` — would otherwise decide
 * what a schema is called in somebody's editor. `typeNameOf` is the single
 * answer to that, and the collision it can produce is already refused on save.
 *
 * Every *inner* name is rewritten for the same reason from the other end. The
 * environment's schemas share one document now, so a `$defs` entry of one of
 * them — or any subschema an author happened to title — is competing for the
 * same identifiers as the schemas themselves, and the tool settles that by
 * numbering whoever asked second. That is the one outcome this file cannot
 * have: `Schemas` would still say `thing: Thing` while `Thing` had become some
 * other schema's private definition.
 */
function prepare(
  name: string,
  content: Record<string, unknown>,
  names: ReadonlySet<string>,
  { taken, plural }: ReservedNames,
): Record<string, unknown> {
  // The same `_component` the validator compiles with (§4.2), from the same
  // function: the compiled copy's `const` is what makes the `oneOf` decidable
  // and this literal is what lets a site `switch` on it, and a second spelling
  // of either would be a discriminant TypeScript trusted and ajv did not.
  const copy = structuredClone(withComponent(content, name)) as Record<string, unknown>
  const owner = typeNameOf(name)
  forEachSchemaNode(copy, (node, path) => {
    rewrite(node, name, names, plural)
    forget(node)
    if (path.length > 0) retitle(node, path, owner, taken)
  })

  delete copy.$id
  copy.title = owner
  return copy
}

/**
 * What a subschema of a schema is called, if it is called anything.
 *
 * A definition keeps a name — it is referenced by pointer and the tool has to
 * declare it — but the name is the owning schema's, so `page`'s `thing` is
 * `PageThing` and cannot be mistaken for a schema called `thing`. Everything
 * else loses its title and is written inline, which is what an untitled
 * subschema would have done anyway: a title is documentation to its author and
 * a declaration to this tool, and only one of those two readings can win.
 *
 * `$id` goes with it, everywhere below the root. The tool names a declaration
 * after `title`, then `$id`, then the key — so a subschema carrying
 * `"$id": "zebra"` claims `Zebra` from the schema of that name (the map would
 * then bind the wrong interface, and compile perfectly while doing it), and one
 * carrying `"$id": "ref"` claims `Ref` from the type this file declares (which
 * does not compile at all). Saving a nested `$id` is refused as well, so this
 * is the second lock rather than the only one — the first schema was stored
 * before the rule existed.
 */
function retitle(
  node: Record<string, unknown>,
  path: string[],
  owner: string,
  taken: Set<string>,
): void {
  delete node.$id

  // Already answered — a reference property is a `Ref<T>` and has no shape of
  // its own left for the tool to name.
  if (typeof node.tsType === 'string') return

  const parent = path.at(-2)
  if (parent !== '$defs' && parent !== 'definitions') {
    delete node.title
    return
  }
  node.title = unique(`${owner}${identifierPart(path.at(-1) ?? '')}`, taken)
}

/**
 * The keywords a type says nothing about, dropped before the tool reads them.
 *
 * `x-quillet` is the API's own vocabulary and none of what survives `rewrite`
 * is a fact about a value: `order`, `preview` and `singleton` describe a form,
 * `label` and `help` describe a control, `translatable` describes a locale, and
 * `language` describes a highlighter (§8.7). The tool has no rule for an
 * unknown keyword, so leaving them in is a bet on it never growing one.
 *
 * `minItems` and `maxItems` are dropped for a sharper reason: the tool turns
 * them into one tuple alternative per legal length, so §4.4's own page — a
 * block list of at most twenty — types as twenty-one tuples, and a site that
 * appends a block stops compiling. The bound is a rule the API enforces on
 * save; the type is an array of the block union, however long the list gets.
 */
function forget(node: Record<string, unknown>): void {
  delete node['x-quillet']
  delete node.minItems
  delete node.maxItems
}

/** A definition's own key, as a fragment of a TypeScript identifier. */
function identifierPart(key: string): string {
  const parts = key.split(/[^A-Za-z0-9]+/).filter((part) => part !== '')
  const pascal = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('')
  return pascal === '' ? 'Definition' : pascal
}

/** `base`, or the first numbered form of it nothing else has claimed. */
function unique(base: string, taken: Set<string>): string {
  let name = base
  for (let n = 2; taken.has(name); n += 1) name = `${base}${n}`
  taken.add(name)
  return name
}

/** The rewrites, applied to one node in schema position. */
function rewrite(
  node: Record<string, unknown>,
  self: string,
  names: ReadonlySet<string>,
  plural: string,
): void {
  const target = referenceNameOf(node)
  if (target !== null) {
    // The property *is* the reference: whatever else the author wrote about the
    // object — `properties`, `required` — describes the inlined document, and
    // the tool is being told the answer rather than asked to work it out.
    for (const keyword of Object.keys(node)) delete node[keyword]
    node.tsType = `Ref<${names.has(target) ? typeNameOf(target) : 'unknown'}>`
    return
  }

  const declaration = declarationFor(node)
  if (declaration !== null) {
    // The property *is* the link, or the asset: whatever else the author wrote
    // about the object describes the shapes this file has already declared, and
    // an `accept` or a `maxBytes` is a rule about an upload rather than a field
    // of anything.
    for (const keyword of Object.keys(node)) delete node[keyword]
    node.tsType = declaration === PLURAL ? plural : declaration
    return
  }

  const blocks = branchNamesOf(node.oneOf)
  if (blocks !== null && blocks.length > 1 && blocks.every((name) => names.has(name))) {
    // A block list of several components, which is the one place the marker is
    // *required* on the wire: `withNamedBlocks` adds `required: ['_component']`
    // to every branch of exactly this `oneOf` (§4.2). The bare interfaces
    // cannot say that — a component embedded as a field, or listed alone, has
    // no marker to carry — so the requirement is written where it holds, as an
    // intersection per member. Without it the union narrows only in the
    // positive: `Cta['_component']` would still include `undefined`, so a block
    // that is not a `cta` could not be excluded, the `never` of an exhaustive
    // `switch` would never be reached, and a block with no marker at all would
    // type-check against a body the API answers 422 to.
    //
    // Handed to the tool as a `tsType` rather than composed in the schema:
    // `withNamedBlocks`' own `$ref`-with-siblings branch makes
    // `json-schema-to-typescript` emit a second, numbered copy of every
    // component it names.
    //
    // Only when this environment holds every name: one it does not is
    // `unknown` (below), and `unknown` swallows a union it is a member of, so
    // there is nothing left for a marker to discriminate.
    for (const keyword of Object.keys(node)) delete node[keyword]
    node.tsType = `(${blocks
      .map((name) => `(${typeNameOf(name)} & { ${COMPONENT_KEY}: '${name}' })`)
      .join(' | ')})`
    return
  }

  const ref = node.$ref
  if (typeof ref !== 'string') return

  if (ref.startsWith('#')) {
    node.$ref = `${pointerTo(self)}${ref.slice(1)}`
    return
  }
  if (SCHEMA_NAME_PATTERN.test(ref) && names.has(ref)) {
    node.$ref = pointerTo(ref)
    return
  }
  // A name this environment does not hold — §2.1 accepts a schema that names
  // one arriving in a later push — or a `$ref` no schema should have been saved
  // with at all. Both become "anything", which is what ajv is told too, rather
  // than a compile failure or, worse, a fetch.
  delete node.$ref
}

/** The map §5 ends the file with: every schema name, and the type it generates. */
function rootInterface(schemas: SchemaBody[]): string {
  if (schemas.length === 0) return `export interface ${ROOT} {}`
  const entries = schemas.map(({ name }) => `  ${propertyName(name)}: ${typeNameOf(name)}`)
  return `export interface ${ROOT} {\n${entries.join('\n')}\n}`
}

/**
 * The map of every data lake: one property per lake, in name order, each the
 * object its fields' paths make. A path's segments are nested object types: a
 * group is a non-nullable object written where its first path appears, and
 * inside a lake or a group the members keep stored order. A lake of one-segment
 * paths is a flat object of its fields.
 *
 * Every field is nullable whatever its copy holds today, because a copy can be
 * unpublished at any time and delivery answers a field it cannot fill with
 * `null` rather than leaving it out. A json copy is the component bound to it
 * where this file declares that component, and `unknown` everywhere else — an
 * unbound copy is anything at all, and a name this file does not hold is a
 * type a consumer could not import.
 *
 * `name` is the one `reservedNames` chose: `Lakes`, or `Lakes2` beside a `lakes`
 * component held over from before the name was reserved.
 */
function lakesInterface(
  name: string,
  lakes: readonly LakeTypeInput[],
  names: ReadonlySet<string>,
): string {
  if (lakes.length === 0) return `export interface ${name} {}`

  const sorted = [...lakes].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const entries = sorted.map((lake) => {
    if (lake.fields.length === 0) return `  ${propertyName(lake.name)}: {}`
    const tree = lakeTree(
      lake.fields.map((field) => [field.name, fieldType(field, names)] as const),
    )
    return `  ${propertyName(lake.name)}: {\n${lakeMembers(tree, 4)}\n  }`
  })
  return `export interface ${name} {\n${entries.join('\n')}\n}`
}

/** One level of a lake's tree, each member `indent` spaces in: a leaf its type, a group an object. */
function lakeMembers(tree: readonly LakeTreeEntry<string>[], indent: number): string {
  const pad = ' '.repeat(indent)
  return tree
    .map(([segment, node]) =>
      node.kind === 'leaf'
        ? `${pad}${segmentName(segment)}: ${node.value}`
        : `${pad}${segmentName(segment)}: {\n${lakeMembers(node.children, indent + 2)}\n${pad}}`,
    )
    .join('\n')
}

/** `ok`, but `'card-declined'` and `'404'` — a path segment is not always an identifier. */
function segmentName(segment: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(segment) ? segment : `'${segment}'`
}

/** What one field of a lake is typed as, from the copy it points at. */
function fieldType(field: LakeTypeInput['fields'][number], names: ReadonlySet<string>): string {
  if (field.type === null) return 'null'
  if (field.type !== 'json') return 'string | null'
  if (field.schema !== null && names.has(field.schema)) return `${ROOT}['${field.schema}'] | null`
  return 'unknown | null'
}

/** `hero`, but `'faq-item'` — a schema name is not always an identifier. */
function propertyName(name: string): string {
  return /^[a-z][a-z0-9]*$/.test(name) ? name : `'${name}'`
}

/**
 * Which schema the failed compile belongs to.
 *
 * Only reached when something has already gone wrong, and worth the second pass
 * it costs: the tool resolves the whole document at once, so its error names a
 * JSON pointer and not a schema anybody wrote. Each schema is retried on its
 * own, with every *other* definition emptied out rather than removed — the
 * pointers into them still resolve, so the only thing that can fail is the
 * schema being asked about.
 *
 * The fallback is the first name in file order. A set that fails only together
 * is not something the rewrites above can produce, but blaming a schema is
 * still a better answer than a 500: it puts the tool's message in front of the
 * one person who can act on it.
 */
async function blame(
  schemas: SchemaBody[],
  names: ReadonlySet<string>,
  err: unknown,
): Promise<TypeGenerationError> {
  for (const schema of schemas) {
    const alone = wrap(
      schemas.map((other) => (other.name === schema.name ? other : { ...other, content: {} })),
      names,
    )
    try {
      await compile(alone as CompilerSchema, ROOT, OPTIONS)
    } catch (only) {
      return new TypeGenerationError(schema.name, reasonOf(only))
    }
  }
  return new TypeGenerationError(schemas[0].name, reasonOf(err))
}

/** The tool's message, or whatever it threw instead of an error. */
function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
