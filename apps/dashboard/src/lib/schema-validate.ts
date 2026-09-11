import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema'
import {
  article,
  isObject,
  listIn,
  MAX_PROBLEMS,
  quotedIn,
  withoutRollups,
  type Problem,
} from './json-schema-problems'

export type { Problem }
export { MAX_PROBLEMS }

/** The prefix every path carries: a document's body *is* the request's content. */
export const CONTENT = 'content'

/** What the API says when a body is refused with nothing specific to report. */
const DOES_NOT_MATCH = 'This body does not match its schema.'

/**
 * The segments of a problem's path, with the `content` prefix taken off —
 * what a walk of the body, or of the text holding it, is done with.
 */
export function problemSegments(path: string): string[] {
  const segments = path.split('.')
  return segments[0] === CONTENT ? segments.slice(1) : segments
}

/**
 * The path as a person reading the body sees it: `title`, `faq.2.answer`.
 *
 * The prefix is true and useless on screen — every path in the list starts with
 * it, and the person is looking at the content already. The body itself keeps
 * its name, because "" would name nothing.
 */
export function problemLabel(path: string): string {
  const segments = problemSegments(path)
  return segments.length === 0 ? CONTENT : segments.join('.')
}

/**
 * One validation failure as a sentence somebody can act on.
 *
 * A port of `apps/api/src/schemas/humanise.ts`, table row for table row, and
 * tested against the same fixtures: an editor must read the same sentence
 * whether the browser noticed the mistake or the server refused the save.
 *
 * The two validators disagree about *shape*, not about facts. ajv hands its
 * `humanise` a `params` object — `{ limit: 3 }`, `{ allowedValues: [...] }` —
 * and `@cfworker/json-schema` has no such thing: an output unit is a keyword, a
 * location in the schema, a location in the instance and a sentence written for
 * whoever is debugging the library. So the structured half is recovered from
 * the schema, by reading the failing keyword's own value at `keywordLocation`
 * (`minLength` *is* the limit, `enum` *is* the allowed values, `type` *is* the
 * type) and passing it in here as `keyword`.
 *
 * Two keywords cannot be answered that way. `required` and the unknown-field
 * pair report a *property*, and the keyword's value is the whole list of
 * required names or the schema additional properties must satisfy — from which
 * the offending one cannot be told, since the library emits one unit per
 * missing name with identical locations. Its `error` text is the only place the
 * name exists, so that is where it is read from.
 *
 * `keyword` is `undefined` whenever the schema could not be walked to — a
 * location that runs through `$ref` is the common one — and every row then
 * falls back to reading the library's sentence. Less exact, and still the same
 * words to the reader.
 */
export function humanise(
  { keyword, error }: Pick<OutputUnit, 'keyword' | 'error'>,
  value: unknown,
): string {
  switch (keyword) {
    case 'required':
      return `Missing \`${propertyIn(error)}\`.`
    case 'type':
      return `Must be ${article(types(value, error))}.`
    case 'enum':
      return `Use one of: ${allowed(value, error).join(', ')}.`
    case 'minLength':
      return `Use at least ${limit(value, error)} characters.`
    case 'maxLength':
      return `Use at most ${limit(value, error)} characters.`
    case 'minimum':
      return `Must be at least ${limit(value, error)}.`
    case 'maximum':
      return `Must be at most ${limit(value, error)}.`
    case 'minItems':
      return `Use at least ${items(limit(value, error))}.`
    case 'maxItems':
      return `Use at most ${items(limit(value, error))}.`
    case 'pattern':
      // Never the pattern itself: a regular expression is not an instruction,
      // and the schema author's `title`/`description` is where the rule belongs.
      return 'Does not match the expected format.'
    case 'additionalProperties':
    case 'unevaluatedProperties':
      return `Unknown field \`${propertyIn(error)}\`.`
    case 'format':
      return `Must be a valid ${format(value, error)}.`
    default:
      return 'Invalid value.'
  }
}

/**
 * The dotted path the failure belongs to: `content.faq.2.answer`.
 *
 * `instanceLocation` is a JSON pointer into the body and the body is the
 * request's `content`, so the prefix is fixed and the segments are the
 * pointer's, array indexes and all. The same two exceptions the API makes
 * (`fieldOf` there): `required` and the unknown-field keywords point their
 * location at the object *holding* the property, and a message filed under the
 * parent would name a field nobody can see.
 */
export function fieldOf({
  keyword,
  error,
  instanceLocation,
}: Pick<OutputUnit, 'keyword' | 'error' | 'instanceLocation'>): string {
  const segments = [CONTENT, ...pointerSegments(instanceLocation)]
  if (
    keyword === 'required' ||
    keyword === 'additionalProperties' ||
    keyword === 'unevaluatedProperties'
  ) {
    segments.push(propertyIn(error))
  }
  return segments.join('.')
}

/**
 * A schema, compiled and ready to be run against as many bodies as somebody
 * types.
 *
 * Opaque on purpose: the pair — the library's validator and the schema the
 * sentences are read back out of — travels together or not at all, and nothing
 * outside this module has any business with either half.
 */
export interface CompiledSchema {
  readonly validator: Validator | null
  readonly schema: Record<string, unknown> | null
}

/** What a schema that could not be compiled, or was never one, validates to. */
const NOTHING_TO_CHECK: CompiledSchema = { validator: null, schema: null }

/**
 * The last validator built for a schema, and the closure it was built with.
 *
 * A `WeakMap` keyed on the schema body, which is the object out of the query
 * cache: it is the same object for as long as the document is open, and it goes
 * away with the cache entry rather than being held alive by this. One entry per
 * schema rather than a map of closures, because a document is edited against
 * one closure at a time and a second entry would only ever hold the previous
 * render's.
 */
const compiled = new WeakMap<object, { refs: Record<string, unknown>; value: CompiledSchema }>()

/**
 * A schema and its closure, built into something a keystroke can be checked
 * against.
 *
 * This is the expensive half and it is the half that does not change while
 * somebody types: a `structuredClone` and an `$id`-stripping walk of the bound
 * schema *and* of every schema it composes, then the library's own compile. It
 * depends on `(schema, refs)` only, so it is cached on exactly those — by
 * identity, which is what React Query's structural sharing already gives both
 * of them.
 *
 * Never throws, for the reason `schemaProblems` never throws: this is advice
 * offered while somebody types, and a schema the library refuses to compile
 * produces *no* problems rather than a problem about the schema. The person
 * editing a document did not write it and cannot fix it from here.
 */
export function compileSchema(schema: unknown, refs: Record<string, unknown> = {}): CompiledSchema {
  if (!isObject(schema)) return NOTHING_TO_CHECK
  const cached = compiled.get(schema)
  if (cached && cached.refs === refs) return cached.value

  let value: CompiledSchema
  try {
    // `shortCircuit: false`: a body with three mistakes in it should list three
    // mistakes, which is what the API's `allErrors` gives and what an editor
    // fixing a form needs — the default stops at the first failing branch.
    const validator = new Validator(registrable(schema), '2020-12', false)
    for (const [name, body] of Object.entries(refs)) {
      validator.addSchema(registrable(isObject(body) ? body : {}), name)
    }
    // Everything still unaccounted for, as "anything". A reference the caller
    // did not supply — never fetched, fetched and missing, or named by a schema
    // that was itself only just loaded — otherwise makes the library throw the
    // moment the walk reaches it, and a body would go from a list of problems
    // to no list at all for want of one component.
    for (const name of unresolved(schema, refs)) validator.addSchema({} as Schema, name)
    value = { validator, schema }
  } catch {
    value = NOTHING_TO_CHECK
  }

  compiled.set(schema, { refs, value })
  return value
}

/**
 * Everything wrong with `content` under a compiled schema, in the API's words.
 *
 * The cheap half, and the one that runs per keystroke: one `validate` call and
 * a walk of what it reported.
 *
 * Never throws and never explains itself, for the same reason `compileSchema`
 * does not: a body the library cannot walk produces *no* problems rather than a
 * problem about the schema, and the server remains the authority on what it
 * will accept.
 */
export function validate({ validator, schema }: CompiledSchema, content: unknown): Problem[] {
  if (validator === null || schema === null) return []

  let errors: OutputUnit[]
  try {
    const result = validator.validate(content)
    if (result.valid) return []
    errors = result.errors
  } catch {
    return []
  }

  const problems: Problem[] = []
  const seen = new Set<string>()
  for (const unit of withoutRollups(errors)) {
    const path = fieldOf(unit)
    // First message per path wins, exactly as `fieldsFrom` does it on the
    // server: the specific error always precedes the wrapper that repeats it.
    if (seen.has(path)) continue
    if (problems.length >= MAX_PROBLEMS) break
    seen.add(path)
    problems.push({ path, message: humanise(unit, keywordValue(schema, unit.keywordLocation)) })
  }
  // A body refused with nothing to say is the one answer a list cannot render.
  if (problems.length === 0) problems.push({ path: CONTENT, message: DOES_NOT_MATCH })
  return problems
}

/**
 * Everything wrong with `content` under `schema`, compiling as it goes.
 *
 * `@cfworker/json-schema` rather than ajv, which is what the API validates
 * with, for the reason `meta-schema.ts` gives: ajv compiles a schema into
 * JavaScript it builds at runtime, and the dashboard is served under a
 * Content-Security-Policy with no `unsafe-eval`.
 *
 * `refs` is every schema this one reaches by bare `$ref`, by name — what
 * `resolveRefs` gathers on the server (`apps/api/src/schemas/schemas.service.ts`)
 * before it compiles. Anything that is not an object — missing, still loading, a
 * body that is not a schema — is registered as `{}`, "anything", exactly as the
 * API registers a reference it cannot find: the rest of the document is still
 * worth checking, and publishing is where a missing half is refused.
 *
 * The convenience form of the two functions above, for a caller with one body
 * to check. A screen that re-checks as somebody types should hold the compiled
 * schema itself, because that is the half worth not paying for twice.
 */
export function schemaProblems(
  schema: unknown,
  content: unknown,
  refs: Record<string, unknown> = {},
): Problem[] {
  return validate(compileSchema(schema, refs), content)
}

/**
 * The browser's problems and the server's, as one list.
 *
 * The server wins per path, because it is the one that refused the save: it
 * validated the same body against the same schema and knows things this side
 * cannot — a reference that points at nothing, a schema published since. Paths
 * it said nothing about keep the browser's answer, since a 422 names only what
 * *it* found and silence about a field is not approval of it.
 *
 * Ordered by the path's code units rather than by `localeCompare`: the order is
 * not a reading of the words, and a collation is — it depends on the browser's
 * locale, so two people looking at the same refused document would scroll two
 * different lists, and `faq.10` would sort before `faq.2` in some of them.
 */
export function mergeProblems(client: Problem[], server: Problem[]): Problem[] {
  const byPath = new Map<string, Problem>()
  for (const problem of client) byPath.set(problem.path, problem)
  for (const problem of server) byPath.set(problem.path, problem)
  return [...byPath.values()]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, MAX_PROBLEMS)
}

/**
 * The names reachable by bare `$ref` from the schema or from anything supplied
 * with it, that nothing supplied answers to.
 */
function unresolved(schema: unknown, refs: Record<string, unknown>): string[] {
  const missing: string[] = []
  for (const body of [schema, ...Object.values(refs)]) {
    for (const name of bareRefNames(body)) {
      if (name in refs || missing.includes(name)) continue
      missing.push(name)
    }
  }
  return missing
}

/**
 * A copy of a schema fit to hand the validator: cloned, and with every `$id`
 * removed.
 *
 * Cloned because the library *writes* to what it is given — dereferencing
 * stamps `__absolute_ref__` and friends onto every node — and what it is given
 * here is a document body out of the query cache, which the editor may open and
 * serialise a moment later. `$id` removed for the reason the API removes it
 * (`withoutIds` in `schemas.service.ts`): a schema is registered under the name
 * Quillet knows it by, and an `$id` of its own would move it somewhere else and
 * leave every `$ref` to it unresolved.
 */
function registrable(schema: Record<string, unknown>): Schema {
  const copy = structuredClone(schema)
  stripIds(copy)
  return copy as Schema
}

/** `$id`, everywhere below a schema. */
function stripIds(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) stripIds(item)
    return
  }
  if (!isObject(node)) return
  delete node.$id
  for (const value of Object.values(node)) stripIds(value)
}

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
 * The value of the keyword that failed, read out of the schema.
 *
 * `keywordLocation` is a JSON pointer into the schema — `#/properties/title/
 * minLength` — so the limit, the allowed values, the expected type and the
 * format name are all one walk away. `undefined` when the walk runs into
 * anything that is not an object on the way, which is what a location through
 * `$ref` or `$dynamicRef` looks like from here.
 */
function keywordValue(schema: Record<string, unknown>, keywordLocation: string): unknown {
  let here: unknown = schema
  for (const segment of pointerSegments(keywordLocation)) {
    if (Array.isArray(here)) here = here[Number(segment)]
    else if (isObject(here)) here = here[segment]
    else return undefined
  }
  return here
}

/**
 * A JSON pointer as the names it addresses. `#` (the library's root) is none.
 *
 * `slice(1)` rather than dropping every empty segment, which is what the API's
 * own `pointerSegments` does: `""` is a legal property name, `#/` addresses it,
 * and a client-side problem that filed it under `content` would sit in a
 * different row from the server's `content.` about the same field.
 *
 * `~1` and `~0` are unescaped, because a property really can be called `a/b`
 * and a path that left it escaped would name a field no form has.
 */
function pointerSegments(pointer: string): string[] {
  const path = pointer.replace(/^#/, '')
  if (path === '') return []
  return path
    .split('/')
    .slice(1)
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
}

/** The first quoted word of a message — which is the property it is about. */
function propertyIn(error: string): string {
  return /"([^"]*)"/.exec(error)?.[1] ?? ''
}

/** `type` as one name or, for a union, several: `string or null`. */
function types(value: unknown, error: string): string {
  const names = Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string'
      ? [value]
      : // "Instance type \"number\" is invalid. Expected \"string\", \"null\"."
        // — the first quoted word is the type the value *has*.
        quotedIn(error).slice(1)
  if (names.length === 0) return 'valid value'
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}

/**
 * The allowed values of an `enum`, as written.
 *
 * From the schema where it can be read, and otherwise out of the library's own
 * message — "Instance does not match any of [\"a\",\"b\"]." prints the list as
 * JSON, which is the one thing in that sentence worth reading back.
 */
function allowed(value: unknown, error: string): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry))
  return listIn(error) ?? []
}

/**
 * The number a bound was set to.
 *
 * From the schema where it can be read, and otherwise the *last* number in the
 * library's message — which is the bound in every sentence it writes about one:
 * "String is too short (1 < 3).", "0 is less than 1.", "Array has too many
 * items (6 > 5)."
 */
function limit(value: unknown, error: string): string {
  if (typeof value === 'number') return String(value)
  const numbers = error.match(/-?\d+(?:\.\d+)?/g)
  return numbers ? numbers[numbers.length - 1] : ''
}

/** "1 item", "2 items" — singular is common enough to be worth getting right. */
function items(count: string): string {
  return `${count} item${count === '1' ? '' : 's'}`
}

/** The name of the `format` that was not satisfied. */
function format(value: unknown, error: string): string {
  return typeof value === 'string' ? value : propertyIn(error)
}
