import { SCHEMA_NAME_PATTERN } from './schema-key'

/**
 * The keywords whose values are *data*, not subschemas.
 *
 * The walk recognises what it is looking at by position rather than by a list
 * of applicator keywords, which is what keeps it working for keywords ajv gains
 * later. That only holds while it stays out of the places a schema quotes a
 * literal value: a reference property's `default` really is
 * `{ "$ref": "landing/hero" }`, and reading it as a schema reference would
 * refuse a perfectly good schema.
 *
 * Skipped in *keyword* position only — see `SCHEMA_MAPS`.
 */
const DATA_KEYWORDS = new Set(['default', 'const', 'enum', 'examples'])

/**
 * The keywords whose value is a map from a name the *author* chose to a
 * subschema.
 *
 * The distinction is the whole reason the walk tracks position. Inside
 * `properties`, `enum` and `const` are the names of two fields and `x-quillet`
 * is the name of a third — none of them is the keyword it is spelled like, and
 * a walk that could not tell the difference would both skip a subschema called
 * `enum` and refuse a property called `x-quillet`.
 */
const SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
])

/**
 * What one visit is told: the node, the dotted path of keys, and the keyword
 * above it.
 *
 * The keyword is the fact two rules of the gate need and the path alone cannot
 * give: a `oneOf` is only a block list when it sits in `items` position, and a
 * node is only an author's property when `properties` reached it. An array
 * member keeps its container's keyword, so `oneOf`'s entries are visited with
 * `parent === 'oneOf'`; the root has none.
 */
export type SchemaVisitor = (
  node: Record<string, unknown>,
  path: string[],
  parent: string | null,
) => void

/**
 * Every object in *schema position* under `node`, outermost first.
 *
 * Structural rather than keyword-driven: a subschema can hang off `properties`,
 * `items`, `$defs`, `allOf`, a keyword ajv adds next year, or one of our own —
 * and a walk that enumerated the applicator keywords would let anything it had
 * not been told about through unvisited. Both callers are safety checks, so the
 * default has to be "looked at".
 *
 * One walk rather than one per question: `meta-validation` asks what is wrong
 * with a schema and `bareRefsIn` asks what it points at, and two copies of the
 * keyword/name distinction would answer differently the first time either was
 * touched.
 */
export function forEachSchemaNode(
  node: unknown,
  visit: SchemaVisitor,
  path: string[] = [],
  parent: string | null = null,
): void {
  if (Array.isArray(node)) {
    // `allOf`, `anyOf`, `oneOf`, `prefixItems`: a list of subschemas, each of
    // which is still under the keyword the list hangs off.
    node.forEach((item, index) => forEachSchemaNode(item, visit, [...path, String(index)], parent))
    return
  }
  if (node === null || typeof node !== 'object') return
  const object = node as Record<string, unknown>

  visit(object, path, parent)

  for (const [keyword, value] of Object.entries(object)) {
    if (DATA_KEYWORDS.has(keyword)) continue
    if (SCHEMA_MAPS.has(keyword)) {
      walkMap(value, visit, [...path, keyword], keyword)
      continue
    }
    forEachSchemaNode(value, visit, [...path, keyword], keyword)
  }
}

/**
 * A name-keyed map of subschemas: every key is a name, every value is a schema.
 *
 * Nothing is visited at this level, because nothing here is a keyword — the map
 * exists only to put the walk back into schema position one level down with the
 * author's name in the path.
 */
function walkMap(node: unknown, visit: SchemaVisitor, path: string[], parent: string): void {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    forEachSchemaNode(value, visit, [...path, name], parent)
  }
}

/** One schema naming another, and where in the schema it does so. */
export type BareRef = { name: string; path: string[] }

/**
 * Every schema this one names by bare name, with the path that names it.
 *
 * A `$ref` is either local (`#/…`, which resolves inside the document) or a
 * bare schema name — `meta-validation` refuses everything else on save. The
 * path is carried because the two callers report it: publishing points at
 * `content.properties.cta.$ref` when the named schema is not live yet, and the
 * compiler uses the names to load what it has to resolve.
 *
 * Not deduplicated: two properties referencing the same schema are two places
 * an author may need to be told about.
 */
export function bareRefsIn(content: unknown): BareRef[] {
  const refs: BareRef[] = []
  forEachSchemaNode(content, (node, path) => {
    const ref = node.$ref
    if (typeof ref === 'string' && SCHEMA_NAME_PATTERN.test(ref)) {
      refs.push({ name: ref, path: [...path, '$ref'] })
    }
  })
  return refs
}
