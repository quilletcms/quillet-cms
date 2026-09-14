/**
 * A body checked against its schema, in the browser.
 *
 * Loaded lazily, and only here and in `meta-schema.ts` is the validator
 * library imported at all: `@cfworker/json-schema` is a third of the documents
 * route's weight, and a Markdown document, a folder's settings or a body with
 * no schema never needs it. So nothing under `src/` imports this module
 * statically — the lint rule in `eslint.config.mjs` says so — and the helpers
 * every screen needs regardless (`CONTENT`, the path readers, `mergeProblems`,
 * `bareRefNames`) live in `json-schema-problems.ts` and `schema-refs.ts`,
 * which cost nothing to load.
 */
import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema'
import {
  article,
  CONTENT,
  isObject,
  listIn,
  MAX_PROBLEMS,
  quotedIn,
  withoutRollups,
  type Problem,
} from './json-schema-problems'
import { bareRefNames } from './schema-refs'

/** What the API says when a body is refused with nothing specific to report. */
const DOES_NOT_MATCH = 'This body does not match its schema.'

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
 * Where the schemas are registered, and the reason it is spelled out.
 *
 * The library resolves a bare id against the *page's* address in a browser —
 * `hero` on `/p/acme/content/landing/hero` is the page itself, which is where the
 * root schema already sits, and the duplicate throws. So a document named
 * after its own schema was checked against nothing, and only in a browser:
 * jsdom's address is the origin, and the suite never saw it. A base of our
 * own makes every name an address nothing else is at, and a bare `$ref` inside
 * any registered schema resolves against the same base — which is how the API
 * reads them (`addSchema(withoutIds(body), name)`, `schemas.service.ts`).
 * Never fetched; `.invalid` is reserved to make sure of it.
 */
const BASE_URI = 'https://schemas.quillet.invalid/'

/**
 * The root schema's address. Off the name space rather than merely unlikely:
 * `__root__` was a name a member could in principle be registered under, and
 * the collision would have thrown the same duplicate, caught, and checked the
 * document against nothing. A query string is not a character a key segment
 * can hold — and a bare `$ref` resolved against this address still lands on
 * `BASE_URI + name`, because relative resolution drops the query.
 */
const ROOT_URI = `${BASE_URI}?root`

const uriOf = (name: string) => `${BASE_URI}${name}`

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
    const root = registrable(schema)
    root.$id = ROOT_URI
    const validator = new Validator(root, '2020-12', false)
    for (const [name, body] of Object.entries(refs)) {
      validator.addSchema(
        withComponentConst(registrable(isObject(body) ? body : {}), name),
        uriOf(name),
      )
    }
    // Everything still unaccounted for, as "anything". A reference the caller
    // did not supply — never fetched, fetched and missing, or named by a schema
    // that was itself only just loaded — otherwise makes the library throw the
    // moment the walk reaches it, and a body would go from a list of problems
    // to no list at all for want of one component.
    for (const name of unresolved(schema, refs)) validator.addSchema({} as Schema, uriOf(name))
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
/**
 * Where in the schema a `oneOf` branch begins: `…/oneOf/1`.
 *
 * The innermost one, because a block list inside a block list nests them and
 * the branch a unit belongs to is the last one its location passes through.
 */
const BRANCH = /^(.*\/oneOf\/\d+)(?:\/|$)/

/** The keyword that says a block is not the component this branch is about. */
const DISCRIMINANT = /\/properties\/_component\/const$/

/** Whether `inner` is at `outer` or inside it, for either kind of pointer. */
const at = (inner: string, outer: string) => inner === outer || inner.startsWith(`${outer}/`)

/**
 * A block's problems, and not the problems of the components it is not (§4.2).
 *
 * `oneOf` reports *every* branch it tried, so a half-filled Hero block in a
 * list that also allows CTA drew, verbatim: "Unknown field `sections`. Invalid
 * value. Missing `label`. Missing `link`." — the CTA branch's required fields
 * on a Hero block, plus a sentence saying the field being filled in does not
 * exist. It stayed until the block was valid, which is the whole time somebody
 * is filling one in.
 *
 * `_component` already says which branch the block is, and the compiled copy
 * carries it as a `const`, so a branch that failed *that* is a branch this
 * block was never being measured against. Its units go, and what is left is
 * the one branch's own complaints.
 *
 * Only when some branch agrees. A block naming a component the list does not
 * allow fails the discriminant everywhere, and dropping every branch would
 * leave a body refused with nothing said about it — so that one keeps all of
 * them, and `oneOf`'s own sentence survives to be reported.
 *
 * The verdict is untouched: this decides what is *said*, never what is valid.
 */
function withoutOtherBranches(errors: OutputUnit[]): OutputUnit[] {
  const dropped: { root: string; branch: string; block: string }[] = []

  for (const unit of errors) {
    if (unit.keyword !== 'oneOf') continue
    const root = unit.keywordLocation
    const block = unit.instanceLocation
    const tried = new Set<string>()
    const wrong = new Set<string>()
    for (const other of errors) {
      if (!other.keywordLocation.startsWith(`${root}/`)) continue
      if (!at(other.instanceLocation, block)) continue
      const branch = BRANCH.exec(other.keywordLocation)?.[1]
      if (branch === undefined || !branch.startsWith(`${root}/`)) continue
      tried.add(branch)
      if (other.keyword === 'const' && DISCRIMINANT.test(other.keywordLocation)) wrong.add(branch)
    }
    if (wrong.size === 0 || wrong.size >= tried.size) continue
    for (const branch of wrong) dropped.push({ root, branch, block })
  }

  if (dropped.length === 0) return errors
  return errors.filter(
    (unit) =>
      !dropped.some(
        ({ branch, block }) =>
          unit.keywordLocation.startsWith(`${branch}/`) && at(unit.instanceLocation, block),
      ),
  )
}

/**
 * The "unknown field" this validator invents about fields the schema declares.
 *
 * `@cfworker/json-schema` runs `additionalProperties` over a property that has
 * *already* failed its own `properties` subschema, so any wrong value inside a
 * closed component produces a second unit saying the property is not allowed at
 * all — and `Unknown field \`title\`.` under the box somebody is typing in is
 * the editor telling them the field they are filling in does not exist. ajv,
 * which is what the API answers with, says no such thing; the two are supposed
 * to read the same.
 *
 * Told apart without walking the schema: a property the schema declares is one
 * some *other* unit reached through `properties/<name>`, and a property it does
 * not declare has no such subschema for anything to have reached. The boolean
 * `false` units the same keyword spawns go with it — they are the "no
 * additional properties" schema failing, and their own location carries nothing
 * that says which keyword sent them.
 */
function withoutInventedUnknowns(errors: OutputUnit[]): OutputUnit[] {
  const declared = (holder: string, property: string): boolean => {
    const path = holder === '#' ? `#/${property}` : `${holder}/${property}`
    return errors.some(
      (unit) =>
        unit.keywordLocation.includes(`/properties/${property}/`) &&
        at(unit.instanceLocation, path),
    )
  }

  const kept = errors.filter((unit) => {
    if (unit.keyword !== 'additionalProperties' && unit.keyword !== 'unevaluatedProperties') {
      return true
    }
    return !declared(unit.instanceLocation, propertyIn(unit.error))
  })

  // A `false` unit is this library's way of reporting the `false` schema
  // `additionalProperties` resolved to. Without the keyword that sent it — and
  // its location is the instance's, so it does not carry one — it says only
  // "Invalid value." about a field nothing is wrong with.
  return kept.filter((unit) => {
    if (unit.keyword !== 'false' || unit.keywordLocation !== unit.instanceLocation) return true
    return kept.some(
      (other) =>
        (other.keyword === 'additionalProperties' || other.keyword === 'unevaluatedProperties') &&
        `${other.instanceLocation === '#' ? '#' : other.instanceLocation}/${propertyIn(other.error)}` ===
          unit.instanceLocation,
    )
  })
}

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
  for (const unit of withoutRollups(withoutInventedUnknowns(withoutOtherBranches(errors)))) {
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

/**
 * `_component`, added to the compiled copy exactly as the API adds it (§4.2).
 *
 * The API injects `properties._component: { const: '<own name>' }` when it
 * compiles, so a stored block body carrying the name validates and `oneOf`
 * becomes decidable. The stored schema does not have the property, so a
 * browser compiling the raw body would refuse every block the form writes —
 * two verdicts about one document, and the wrong one arriving first.
 *
 * Optional, and `const` rather than `enum`: an item that says `hero` matches
 * `hero` and nothing else, which is what tells a `cta` and a `button` of the
 * same shape apart. `additionalProperties: false` is unaffected, because the
 * property is in `properties`.
 */
function withComponentConst(schema: Schema, name: string): Schema {
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) return schema
  return {
    ...schema,
    properties: { ...schema.properties, _component: { const: name } },
  } as Schema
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
