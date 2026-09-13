import { isObject } from './json-schema-problems'

/**
 * A schema's name, as the API spells it (`SCHEMA_NAME_PATTERN` in
 * `apps/api/src/schemas/schema-key.ts`): lowercase alphanumerics and dashes,
 * starting with an alphanumeric.
 */
const SCHEMA_NAME = /^[a-z0-9][a-z0-9-]*$/

/**
 * The keywords whose values are *data* rather than subschemas.
 *
 * The walk below recognises a schema by position, which only works while it
 * stays out of the places a schema quotes a literal: a reference property's
 * `default` really is `{ "$ref": "landing/hero" }`, and reading that as a
 * schema reference would send the dashboard looking for a schema called after a
 * document. The same set the API's `schema-walk.ts` skips.
 */
const DATA_KEYWORDS = new Set(['default', 'const', 'enum', 'examples'])

/**
 * The keywords whose value maps a name the *author* chose to a subschema — so
 * a property called `enum` is a property, not a keyword.
 */
const SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
])

/**
 * Every schema this one names by bare `$ref`, in the order it names them.
 *
 * A bare name rather than a pointer or a URL is how one Quillet schema composes
 * another (`bareRefsIn` in `apps/api/src/schemas/schema-walk.ts`), and it is
 * the only kind of reference that has to be *fetched*: `#/$defs/…` is already
 * in the body.
 *
 * On its own rather than beside `compileSchema`, because the closure is
 * gathered *before* anything is compiled — by the editor's schema hook, on
 * every render, with the validator library not yet loaded.
 */
export function bareRefNames(schema: unknown): string[] {
  const names: string[] = []
  walkSchema(schema, (node) => {
    const ref = node.$ref
    if (typeof ref === 'string' && SCHEMA_NAME.test(ref) && !names.includes(ref)) names.push(ref)
  })
  return names
}

/** Every object in schema position under `node`, outermost first. */
function walkSchema(node: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkSchema(item, visit)
    return
  }
  if (!isObject(node)) return

  visit(node)
  for (const [keyword, value] of Object.entries(node)) {
    if (DATA_KEYWORDS.has(keyword)) continue
    if (SCHEMA_MAPS.has(keyword)) {
      if (isObject(value)) for (const sub of Object.values(value)) walkSchema(sub, visit)
      continue
    }
    walkSchema(value, visit)
  }
}

/**
 * Every component this one points *at* by `x-quillet.ref`, direct only.
 *
 * Beside `bareRefNames` because they are two halves of one question — what
 * this schema reaches — and the delete guard needs both: an embed makes the
 * target structurally necessary, a reference makes it a live target, and either
 * is a reason a component is in use (§8.5). `*` is not a name and is skipped:
 * a property that takes any component at all keeps none of them alive.
 */
export function refTargetsIn(schema: unknown): string[] {
  const names: string[] = []
  walkSchema(schema, (node) => {
    const x = node['x-quillet']
    if (!isObject(x)) return
    const ref = x.ref
    if (typeof ref === 'string' && ref !== '*' && !names.includes(ref)) names.push(ref)
  })
  return names
}
