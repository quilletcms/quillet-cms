import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema'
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

/** The meta-schema's own id, which every part of it refers back to. */
const META_ID = 'https://json-schema.org/draft/2020-12/schema'

/**
 * The vendored documents with `$dynamicRef`/`$dynamicAnchor` resolved by hand.
 *
 * This is what makes meta-validation check anything below the root. The
 * meta-schema recurses through `{ "$dynamicRef": "#meta" }` — that is how
 * `properties`, `items`, `$defs` and the rest say "and this is a schema too" —
 * and `@cfworker/json-schema` 4.1.1 does not implement the keyword: it knows
 * 2019-09's `$recursiveRef` and stops at an unknown `$dynamicRef`, so every
 * subschema was accepted whatever it contained. `{ "properties": { "a": {
 * "type": "strng" } } }` came back clean while the dialog said it had been
 * checked against the specification.
 *
 * The rewrite is exact for *this* document. `$dynamicRef` differs from `$ref`
 * only when an extension of the meta-schema redefines the `meta` anchor, and
 * nothing here extends it — the eight documents are the standard's own text and
 * are never joined by a ninth. So `#meta` always resolves to the root, which is
 * what `$ref` to the root's `$id` says directly. The anchors go with it because
 * an anchor nothing refers to is a keyword the library would have to understand
 * for no reason.
 */
function resolved(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(resolved)
  if (typeof node !== 'object' || node === null) return node

  const out: Record<string, unknown> = {}
  for (const [keyword, value] of Object.entries(node)) {
    if (keyword === '$dynamicAnchor') continue
    if (keyword === '$dynamicRef' && value === '#meta') out.$ref = META_ID
    else out[keyword] = resolved(value)
  }
  return out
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
 * It also *asserts* `format` rather than collecting it as an annotation, which
 * 2020-12 leaves optional and off by default, and offers no way to turn off. In
 * the meta-schema that reaches `$id`, `$anchor`, `$ref` and `$schema` only, so
 * the dialog can refuse a `$id` the server would take. A divergence towards
 * strictness, on four keywords nobody writes by hand, and the server stays the
 * authority on what is accepted.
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
  // `as Schema`: the rewrite walks plain JSON and hands back plain JSON, and
  // what it was given is the standard's own text — the library's type is the
  // right one for the result and there is nothing here that could check it.
  const built = new Validator(resolved(META_SCHEMA) as Schema, '2020-12', false)
  for (const vocabulary of META_VOCABULARIES) built.addSchema(resolved(vocabulary) as Schema)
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

/** `["a","b"]` out of the tail of a message, or `null` if it is not there. */
function listIn(message: string): string[] | null {
  const found = /\[.*\]/.exec(message)
  if (!found) return null
  try {
    const parsed: unknown = JSON.parse(found[0])
    return Array.isArray(parsed) ? parsed.map((value) => String(value)) : null
  } catch {
    return null
  }
}

/** `"object", "boolean"` → `['object', 'boolean']`. */
function quotedIn(message: string): string[] {
  return [...message.matchAll(/"([^"]*)"/g)].map((match) => match[1])
}

/** `object` → `an object`, so a sentence reads as one. */
function article(word: string): string {
  return `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`
}

/** `a, b or c`, which is how a person lists alternatives. */
function orList(words: string[]): string {
  if (words.length <= 1) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
}

/**
 * The validator's output as a sentence.
 *
 * The library writes for whoever is debugging the library — "Instance does not
 * match any of [\"array\",…]" is a true thing to say about a JSON Schema
 * keyword and not a thing to say to somebody who has just mistyped `string`.
 * Everything here is the same fact in the words the rest of the dashboard uses,
 * and `Missing \`x\`.` is deliberately the API's own wording
 * (`apps/api/src/schemas/humanise.ts`) so a client-side problem and a 422 in
 * the same list do not read as two different systems.
 *
 * Exported so the table can be tested as a table. Going through
 * `schemaProblems` for each row would mean inventing a schema that fails on
 * each keyword, and two of them — `required`, `additionalProperties` — the
 * meta-schema cannot be made to raise at all.
 */
export function humanise({ keyword, error }: Pick<OutputUnit, 'keyword' | 'error'>): string {
  switch (keyword) {
    case 'enum': {
      const values = listIn(error)
      return values ? `Use one of: ${values.join(', ')}.` : sentence(error)
    }
    case 'type': {
      // The expected types are the quoted words after "Expected"; the first
      // quoted word in the message is the type the value actually has.
      const expected = quotedIn(error).slice(1)
      if (expected.length === 0) return sentence(error)
      return expected.length === 1
        ? `Must be ${article(expected[0])}.`
        : `Must be ${orList(expected.map(article))}.`
    }
    case 'required': {
      const missing = /"([^"]+)"/.exec(error)
      return missing ? `Missing \`${missing[1]}\`.` : sentence(error)
    }
    case 'format': {
      const format = /"([^"]+)"/.exec(error)
      return format ? `Must be a valid ${format[1]}.` : sentence(error)
    }
    case 'additionalProperties':
    case 'unevaluatedProperties': {
      const unknown = /"([^"]+)"/.exec(error)
      return unknown ? `Unknown keyword \`${unknown[1]}\`.` : sentence(error)
    }
    default:
      return sentence(error)
  }
}

/** Whatever the library said, trimmed and made to end like a sentence. */
function sentence(message: string): string {
  const trimmed = message.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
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
 * The instance location has to match too, and by whole segments: two different
 * properties can fail under the same keyword location and neither is the
 * other's summary, and `#/properties/a` is not an ancestor of
 * `#/properties/ab`.
 */
function summarises(outer: OutputUnit, inner: OutputUnit): boolean {
  return (
    inner.keywordLocation.startsWith(`${outer.keywordLocation}/`) &&
    (inner.instanceLocation === outer.instanceLocation ||
      inner.instanceLocation.startsWith(`${outer.instanceLocation}/`))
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
    problems.push({ path: dotted(error.instanceLocation), message: humanise(error) })
  }
  // Every error was a roll-up of something — impossible for output this library
  // produces, and not worth an empty list that would read as "no problems".
  if (problems.length === 0 && errors.length > 0) {
    problems.push({ path: dotted(errors[0].instanceLocation), message: humanise(errors[0]) })
  }
  return problems
}
