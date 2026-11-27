import { indexFolderOf } from '../documents/key.util'
import { isLakeKey } from '../documents/lake-key'
import { isSchemaKey } from './schema-key'
import {
  matchesIn,
  matchesPattern,
  propertyPathsOf,
  type BranchCondition,
  type SchemaPath,
  type SchemaResolver,
  type WhenUnnamed,
} from './schema-paths'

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
  /**
   * The same path, as the segments the walk descended.
   *
   * What anything writing *into* the body has to address it by. A key may hold
   * a dot — an author's JSON is their own — so `a.b` splits back into `a` then
   * `b`, which is a different slot: the inliner wrote somebody else's document
   * over an unrelated field and left the real pointer unresolved while
   * reporting it resolved.
   */
  segments: readonly string[]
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
    found.push({ path: path.join('.'), segments: path, key: node.$ref })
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
export type ReferenceProperty = {
  path: string
  ref: string
  /** The block lists this property sits inside — see `BranchCondition`. */
  branches?: readonly BranchCondition[]
}

/**
 * Every `x-quillet.ref` property of a schema, as a pattern into a body.
 *
 * A projection of `propertyPathsOf` rather than a second walk: "is this
 * property a reference" and "is this property a link" are asked of the same
 * node on the same save, and two descents would answer differently the first
 * time either was touched. The walk's own rules — which keywords put a value
 * at a path a body can be addressed by, how a `$ref` and a cycle are followed,
 * why a missing schema resolves to nothing — live in `schema-paths`.
 */
export async function referencePropertiesOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<ReferenceProperty[]> {
  const paths = await propertyPathsOf(schema, resolve)
  return referencePropertiesIn(paths)
}

/** The reference half of a descent that has already been made. */
export function referencePropertiesIn(paths: readonly SchemaPath[]): ReferenceProperty[] {
  return paths
    .filter((entry): entry is SchemaPath & { ref: string } => entry.ref !== undefined)
    .map((entry) => ({
      path: entry.path,
      ref: entry.ref,
      ...(entry.branches ? { branches: entry.branches } : {}),
    }))
}

export { matchesPattern, type SchemaResolver } from './schema-paths'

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

/**
 * The schema a reference at `path` must point at, or `null` when the schema
 * says nothing about that path.
 *
 * `null` is the schema-less case and stays permissive (§4.1): a `{ "$ref": … }`
 * somewhere the schema never marked is still extracted — so delivery inlines it
 * and a deletion is guarded — and its target is simply not checked.
 *
 * `content` is the body the path came out of, and it is what tells two
 * components in one block list apart: `quote.rel` and `snippet.rel` are the
 * same path and may name different schemas, so the block's `_component` is
 * what decides which rule a given reference is under. A property qualified by
 * a branch is skipped where the body names nothing — an untyped reference is
 * the permissive case, not a refusal — and a caller with no body in hand gets
 * only the unqualified properties, for the same reason.
 */
export function referenceNameAt(
  properties: readonly ReferenceProperty[],
  path: string,
  content?: unknown,
  unnamed: WhenUnnamed = 'skip',
): string | null {
  const segments = path === '' ? [] : path.split('.')
  return (
    properties.find((property) =>
      property.branches
        ? matchesIn(property, segments, content, unnamed)
        : matchesPattern(path, property.path),
    )?.ref ?? null
  )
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

/** What a reference to `_index`, a schema document or a data lake is told. */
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
 * anything is looked up: these are refusals about the key itself (§4.1).
 * `_index` is a folder's settings and `_schemas/…` is a rule rather than
 * content — neither is served by delivery, so inlining one would put something
 * on a page that nobody can read any other way — and a document that referenced
 * itself would be a resolution that never terminates. A `_lakes/…` key is a
 * list of copies rather than a copy (design §5): no document may inline one,
 * and so a lake cannot hold another.
 */
export function refusedReference(key: string, own: string): string | null {
  if (key === own) return SELF_REFERENCE
  if (isSchemaKey(key) || isLakeKey(key) || indexFolderOf(key) !== null) return RESERVED_REFERENCE
  return null
}
