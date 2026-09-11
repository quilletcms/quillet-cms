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
 * `items` (an array element, which contributes a `*`) and bare `$ref` (another
 * schema, loaded through the resolver), because those are the three things that
 * put a *value* at a path a body can be addressed by. A `oneOf` or a
 * `patternProperties` describes several shapes at once, so no single path
 * pattern is true of it, and a check that guessed one would refuse bodies for a
 * property the author never wrote.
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
  await descend(schema, [], found, resolve, new Set())
  return found
}

async function descend(
  node: unknown,
  path: string[],
  found: ReferenceProperty[],
  resolve: SchemaResolver,
  seen: ReadonlySet<string>,
): Promise<void> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  const schema = node as Record<string, unknown>

  const ref = referenceNameOf(schema)
  if (ref !== null) {
    // The property is the reference: nothing below it is part of the body.
    found.push({ path: path.join('.'), ref })
    return
  }

  const named = schema.$ref
  if (typeof named === 'string' && SCHEMA_NAME_PATTERN.test(named)) {
    // Cycles are ordinary — a page holds a page — and are cut by the name
    // rather than by a depth: a schema that has already been opened on this
    // path would contribute the same properties one level deeper, for ever.
    if (seen.has(named)) return
    await descend(await resolve(named), path, found, resolve, new Set([...seen, named]))
    return
  }

  const properties = schema.properties
  if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
    for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
      await descend(value, [...path, name], found, resolve, seen)
    }
  }

  // `items` is the schema of *every* element, so one pattern with a wildcard
  // index covers the whole array however long a body makes it.
  if (schema.items !== undefined) {
    await descend(schema.items, [...path, WILDCARD], found, resolve, seen)
  }
}

/** The schema a property's `x-quillet.ref` names, or `null` for any other property. */
function referenceNameOf(schema: Record<string, unknown>): string | null {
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
