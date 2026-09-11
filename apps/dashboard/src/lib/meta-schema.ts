import { Validator, type OutputUnit } from '@cfworker/json-schema'
import { META_SCHEMA, META_VOCABULARIES } from './json-schema-2020-12'

/** One thing wrong with a schema: where it is, and what is wrong with it. */
export interface SchemaProblem {
  /**
   * The dotted path inside the schema, `''` for the schema itself. The same
   * spelling the API's 422 `content.<path>` uses, minus the prefix, so a
   * client-side problem and a server-side one can be listed together.
   */
  path: string
  message: string
}

/**
 * Built once, on first use.
 *
 * `@cfworker/json-schema` rather than ajv, which is what the API validates
 * with: ajv compiles a schema into JavaScript it builds at runtime, and the
 * dashboard is served under a Content-Security-Policy with no `unsafe-eval`.
 * This one walks the schema instead — slower per check and fast enough for a
 * document somebody is typing — and needs no code generation to do it.
 *
 * Lazily, because the meta-schema is nine kilobytes of JSON and the validator
 * has to dereference all eight documents before it can answer anything. Only
 * the New schema dialog ever asks.
 */
let validator: Validator | null = null

function metaValidator(): Validator {
  if (validator) return validator
  // `shortCircuit: false`: a schema with three mistakes in it should list three
  // mistakes. The default stops at the first failing branch, which would make
  // fixing one problem reveal the next.
  const built = new Validator(META_SCHEMA, '2020-12', false)
  for (const vocabulary of META_VOCABULARIES) built.addSchema(vocabulary)
  validator = built
  return built
}

/**
 * `#/properties/title` → `properties.title`; `#` → `''`.
 *
 * JSON Pointer's escapes are undone on the way: a property really called `a/b`
 * arrives as `a~1b` and has to be shown as what somebody typed.
 */
function dotted(instanceLocation: string): string {
  return instanceLocation
    .replace(/^#\/?/, '')
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    .join('.')
}

/**
 * Whether `outer` is an error the validator raised only because `inner` failed.
 *
 * The output is a tree flattened into a list: an `allOf` that failed reports
 * itself, then the `$ref` under it, then the `properties` under that, then the
 * keyword that actually disagreed with the value — four entries for one
 * mistake, three of which say "a subschema had errors". A roll-up is exactly an
 * entry whose keyword location is a prefix of a deeper one about the same part
 * of the schema, so that is what gets dropped.
 *
 * The instance location has to match too. Two different properties can fail
 * under the same keyword location, and neither of them is the other's summary.
 */
function summarises(outer: OutputUnit, inner: OutputUnit): boolean {
  return (
    inner.keywordLocation.startsWith(`${outer.keywordLocation}/`) &&
    inner.instanceLocation.startsWith(outer.instanceLocation)
  )
}

/**
 * What is wrong with this schema, as sentences under the paths they are about.
 *
 * One problem per place, not per failed branch: `"type": "objekt"` fails both
 * halves of the meta-schema's `anyOf` — it is neither a type name nor an array
 * of them — and reporting that twice tells nobody anything the first line did
 * not. The first is kept, which is the one about the shape that was actually
 * written.
 *
 * An empty list means the meta-schema is satisfied. It does not mean the schema
 * is *useful*: the server is still the authority on what Quillet will accept,
 * and this only stops somebody sending it something that is not a schema at all.
 */
export function schemaProblems(schema: unknown): SchemaProblem[] {
  const { valid, errors } = metaValidator().validate(schema)
  if (valid) return []

  const problems: SchemaProblem[] = []
  const seen = new Set<string>()
  for (const error of errors) {
    if (errors.some((other) => summarises(error, other))) continue
    if (seen.has(error.instanceLocation)) continue
    seen.add(error.instanceLocation)
    problems.push({ path: dotted(error.instanceLocation), message: error.error })
  }
  // Every error was a roll-up of something — impossible for output this library
  // produces, and not worth an empty list that would read as "no problems".
  if (problems.length === 0 && errors.length > 0) {
    problems.push({ path: dotted(errors[0].instanceLocation), message: errors[0].error })
  }
  return problems
}
