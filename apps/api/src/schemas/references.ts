import { indexFolderOf } from '../documents/key.util'
import { isSchemaKey, SCHEMA_NAME_PATTERN } from './schema-key'

/**
 * A reference in a document body: `{ "$ref": "<key>" }` and nothing else.
 *
 * The "nothing else" is the whole rule (§4.1). An object that carries a `$ref`
 * *and* a sibling field is a body somebody wrote on purpose — a footnote with a
 * `$ref` label, a row of a table — and inlining it on delivery would replace
 * their object with somebody else's document. One key is the only shape that
 * cannot mean anything but a reference.
 */
export function isReference(value: unknown): value is { $ref: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 1 && keys[0] === '$ref' && typeof (value as { $ref: unknown }).$ref === 'string'
  )
}

/** One reference found in a body: where it is, and what it points at. */
export type ContentReference = {
  /** Dotted and root-relative — `blocks.2.cta`, with no `content.` prefix. */
  path: string
  key: string
}

/**
 * Every reference in a body, in the order a depth-first walk meets them.
 *
 * Every *path* rather than every key: the same component used in three slots is
 * one entry in `refs[]` and three places an author may have to be told about,
 * and the references endpoint reports each of them.
 */
export function collectReferences(content: unknown): ContentReference[] {
  const found: ContentReference[] = []
  walk(content, [], found)
  return found
}

function walk(node: unknown, path: string[], found: ContentReference[]): void {
  if (isReference(node)) {
    found.push({ path: path.join('.'), key: node.$ref })
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, [...path, String(index)], found))
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    walk(value, [...path, name], found)
  }
}

/** The distinct keys of a body's references, sorted — what `refs[]` holds. */
export function refKeysOf(references: ContentReference[]): string[] {
  return [...new Set(references.map((reference) => reference.key))].sort()
}

/**
 * One place a schema says a reference belongs, and what it must point at.
 *
 * `path` is a *pattern* rather than a path: a schema describes a shape, and the
 * shape of an array says nothing about how many entries a body will put in it.
 * `*` stands for one array index — see `matchesPattern`.
 */
export type ReferenceProperty = { path: string; ref: string }

/** How the walk loads a schema another one names by bare `$ref`. */
export type SchemaResolver = (name: string) => Promise<Record<string, unknown> | null>

/**
 * Every `x-quillet.ref` property of a schema, as a pattern into a body.
 *
 * Structural, and deliberately narrow: it descends `properties` (a named field),
 * `items` (an array element, which contributes a `*`) and `$ref` — either
 * `#/…`, resolved as a JSON pointer into the schema being walked, or a bare
 * name, loaded through the resolver. Those are the things that put a *value* at
 * a path a body can be addressed by. A `oneOf` or a `patternProperties`
 * describes several shapes at once, so no single path pattern is true of it, and
 * a check that guessed one would refuse bodies for a property the author never
 * wrote.
 *
 * `$defs` is the ordinary way to write a schema whose shape repeats, so a walk
 * that stopped at `#/$defs/…` would silently stop checking the references of
 * every schema that had been tidied up.
 *
 * The resolver is the caller's, so the version read matches the version the
 * body was validated against: the draft on a save, what is live on a publish.
 * A schema that is missing resolves to nothing rather than failing — §2.1
 * accepts a schema naming one that has not arrived yet, and publishing is where
 * that becomes an error.
 */
export async function referencePropertiesOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<ReferenceProperty[]> {
  const found: ReferenceProperty[] = []
  await descend(schema, [], {
    found,
    resolve,
    root: schema,
    names: new Set(),
    pointers: new Set(),
  })
  return found
}

/**
 * What a descent carries besides the node it is at and the path that reached it.
 *
 * Both `seen` sets are scoped to the *path* rather than to the walk: a schema
 * reachable down two different properties is two reference properties, and only
 * a branch that has already opened something is going round in a circle. They
 * are two sets rather than one because a pointer means nothing outside the
 * document it points into — `#/$defs/item` in `page` and in `cta` are two
 * different subschemas that happen to be spelled the same.
 */
type Descent = {
  found: ReferenceProperty[]
  resolve: SchemaResolver
  /** The schema `#/…` resolves against: whichever one is being walked now. */
  root: unknown
  names: ReadonlySet<string>
  pointers: ReadonlySet<string>
}

async function descend(node: unknown, path: string[], at: Descent): Promise<void> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  const schema = node as Record<string, unknown>

  const ref = referenceNameOf(schema)
  if (ref !== null) {
    // The property is the reference: nothing below it is part of the body.
    at.found.push({ path: path.join('.'), ref })
    return
  }

  const named = schema.$ref
  // Cycles are ordinary — a page holds a page — and are cut by what has been
  // opened rather than by a depth: a schema already open on this path would
  // contribute the same properties one level deeper, for ever.
  if (typeof named === 'string' && named.startsWith('#')) {
    if (at.pointers.has(named)) return
    const pointed = resolvePointer(at.root, named)
    await descend(pointed, path, { ...at, pointers: new Set([...at.pointers, named]) })
    return
  }
  if (typeof named === 'string' && SCHEMA_NAME_PATTERN.test(named)) {
    if (at.names.has(named)) return
    const other = await at.resolve(named)
    // A new root, and no pointers: a `#/$defs/…` inside the schema just loaded
    // points into *that* one, and the pointers opened here say nothing there.
    await descend(other, path, {
      ...at,
      root: other,
      names: new Set([...at.names, named]),
      pointers: new Set(),
    })
    return
  }

  const properties = schema.properties
  if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
    for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
      await descend(value, [...path, name], at)
    }
  }

  // `prefixItems` types the array position by position, so each entry's index
  // is a segment the schema really did name — a wildcard here would let a
  // reference typed for slot 0 be checked against slot 1's schema.
  //
  // Before `items`, and that order is the rule rather than a preference: in
  // 2020-12 `items` describes the elements *past* the prefix, and
  // `referenceNameAt` takes the first pattern that matches — so the literal
  // index has to be offered before the wildcard that would also swallow it.
  if (Array.isArray(schema.prefixItems)) {
    for (const [index, item] of schema.prefixItems.entries()) {
      await descend(item, [...path, String(index)], at)
    }
  }

  // `items` is the schema of every element the prefix did not name, so one
  // pattern with a wildcard index covers the rest however long a body is.
  if (schema.items !== undefined) {
    await descend(schema.items, [...path, WILDCARD], at)
  }
}

/**
 * The subschema a `#/…` reference names, or `null` when it names nothing.
 *
 * RFC 6901, which is two escapes and a walk. `#` on its own is the root, which
 * is how a recursive schema spells itself.
 */
function resolvePointer(root: unknown, ref: string): unknown {
  let node = root
  for (const escaped of ref.slice(1).split('/')) {
    if (escaped === '') continue
    // `~1` before `~0`, or an escaped tilde in front of a `1` would be read as
    // an escaped slash.
    const segment = escaped.replace(/~1/g, '/').replace(/~0/g, '~')
    if (node === null || typeof node !== 'object') return null
    node = Array.isArray(node) ? node[Number(segment)] : (node as Record<string, unknown>)[segment]
  }
  return node ?? null
}

/**
 * The schema a property's `x-quillet.ref` names, or `null` for any other
 * property.
 *
 * Exported for the type generator, which asks the same question of the same
 * nodes and has to get the same answer: a property this says is a reference is
 * typed `Ref<T>` in the generated file and checked as a reference on save, and
 * two spellings of "is this a reference" would eventually disagree.
 */
export function referenceNameOf(schema: Record<string, unknown>): string | null {
  const keyword = schema['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return null
  const ref = (keyword as { ref?: unknown }).ref
  return typeof ref === 'string' ? ref : null
}

/** What a pattern puts where a body has an array index. */
const WILDCARD = '*'

/**
 * Whether a body path is one of the places a pattern describes.
 *
 * Segment for segment, with `*` matching exactly one — an array index, which is
 * the only thing a schema cannot name in advance. Never a suffix or a prefix
 * match: `blocks` and `blocks.0` are a property and an element of it, and a
 * check that confused the two would look for a reference where the body holds
 * the array itself.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const segments = path.split('.')
  const wanted = pattern.split('.')
  if (segments.length !== wanted.length) return false
  return wanted.every((segment, index) => segment === WILDCARD || segment === segments[index])
}

/**
 * The schema a reference at `path` must point at, or `null` when the schema
 * says nothing about that path.
 *
 * `null` is the schema-less case and stays permissive (§4.1): a `{ "$ref": … }`
 * somewhere the schema never marked is still extracted — so delivery inlines it
 * and a deletion is guarded — and its target is simply not checked.
 */
export function referenceNameAt(properties: ReferenceProperty[], path: string): string | null {
  return properties.find((property) => matchesPattern(path, property.path))?.ref ?? null
}

/**
 * The request field a reference at `path` is reported under.
 *
 * `content` on its own for the root, because a json body may itself be nothing
 * but a reference — `{ "$ref": "components/hero" }` is a legal object body —
 * and `content.` with nothing after it addresses no input a form could put a
 * message under.
 */
export const referenceField = (path: string): string =>
  path === '' ? 'content' : `content.${path}`

/** What a document pointing at itself is told. */
export const SELF_REFERENCE = 'A document cannot reference itself.'

/** What a reference to `_index` or to a schema document is told. */
export const RESERVED_REFERENCE = 'Reserved documents cannot be referenced.'

/** What a typed reference to a key that holds nothing is told. */
export const noDocumentAt = (key: string): string => `No document at "${key}".`

/** What a typed reference to a document of the wrong kind is told. */
export const notOfSchema = (key: string, name: string): string =>
  `"${key}" is not a "${name}" document.`

/** The same for `"*"`, which asks only that the target be a document body. */
export const notJson = (key: string): string => `"${key}" is not a json document.`

/** What a publish whose target is not live yet is told. */
export const publishTargetFirst = (key: string): string => `Publish "${key}" first.`

/**
 * Why this key may not be referenced at all, or `null` when it may.
 *
 * Checked for *every* reference rather than only the typed ones, and before
 * anything is looked up: these three are refusals about the key itself (§4.1).
 * `_index` is a folder's settings and `_schemas/…` is a rule rather than
 * content — neither is served by delivery, so inlining one would put something
 * on a page that nobody can read any other way — and a document that referenced
 * itself would be a resolution that never terminates.
 */
export function refusedReference(key: string, own: string): string | null {
  if (key === own) return SELF_REFERENCE
  if (isSchemaKey(key) || indexFolderOf(key) !== null) return RESERVED_REFERENCE
  return null
}
