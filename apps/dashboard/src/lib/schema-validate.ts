import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema'

/**
 * One thing wrong with a document's body: the field it is about, and what is
 * wrong with it.
 *
 * `path` is spelled exactly as the API keys its 422 `fields` —
 * `content.faq.2.answer` — because the two lists are shown as one: a problem
 * this file found while somebody was typing and a problem the server answered
 * with have to be about the same field when they are about the same field.
 */
export interface Problem {
  path: string
  message: string
}

/**
 * As many failing fields as one list names, which is the API's own cap
 * (`MAX_FIELDS` in `apps/api/src/schemas/validate.ts`).
 */
export const MAX_PROBLEMS = 50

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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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
 * Everything wrong with `content` under `schema`, in the API's words.
 *
 * `@cfworker/json-schema` rather than ajv, which is what the API validates
 * with, for the reason `meta-schema.ts` gives: ajv compiles a schema into
 * JavaScript it builds at runtime, and the dashboard is served under a
 * Content-Security-Policy with no `unsafe-eval`.
 *
 * Never throws and never explains itself: this is advice offered while somebody
 * types, so a schema that is not an object, one the library refuses to compile,
 * and a body it cannot walk all produce *no* problems rather than a problem
 * about the schema. The person editing a document did not write the schema and
 * cannot fix it from here, and the server remains the authority on what it will
 * accept.
 */
export function schemaProblems(schema: unknown, content: unknown): Problem[] {
  if (!isObject(schema)) return []

  let errors: OutputUnit[]
  try {
    // `shortCircuit: false`: a body with three mistakes in it should list three
    // mistakes, which is what the API's `allErrors` gives and what an editor
    // fixing a form needs — the default stops at the first failing branch.
    const result = new Validator(schema as Schema, '2020-12', false).validate(content)
    if (result.valid) return []
    errors = result.errors
  } catch {
    return []
  }

  const problems: Problem[] = []
  const seen = new Set<string>()
  for (const unit of errors) {
    if (errors.some((other) => summarises(unit, other))) continue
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
 * The browser's problems and the server's, as one list.
 *
 * The server wins per path, because it is the one that refused the save: it
 * validated the same body against the same schema and knows things this side
 * cannot — a reference that points at nothing, a schema published since. Paths
 * it said nothing about keep the browser's answer, since a 422 names only what
 * *it* found and silence about a field is not approval of it.
 */
export function mergeProblems(client: Problem[], server: Problem[]): Problem[] {
  const byPath = new Map<string, Problem>()
  for (const problem of client) byPath.set(problem.path, problem)
  for (const problem of server) byPath.set(problem.path, problem)
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_PROBLEMS)
}

/**
 * Whether `outer` is a failure the validator reported only because `inner`
 * failed — the same roll-up rule `meta-schema.ts` applies, and needed here for
 * the same reason: the output is a tree flattened into a list. A wrong `title`
 * arrives as `properties` saying a property did not match, then the `type` that
 * actually disagreed, and only the second one names a field.
 *
 * `additionalProperties: false` survives it, and must: the library reports the
 * refusal itself and then a second unit for the `false` schema whose keyword
 * location it sets to the *instance* location rather than to anything under
 * `additionalProperties`. So the wrapper is not a summary of it, and the
 * wrapper is the one that knows the property's name. With a *schema* for
 * `additionalProperties` the sub-errors are located under the keyword as usual,
 * and the wrapper — which would have called a wrongly-typed value an unknown
 * field — is dropped.
 */
function summarises(outer: OutputUnit, inner: OutputUnit): boolean {
  return (
    inner.keywordLocation.startsWith(`${outer.keywordLocation}/`) &&
    (inner.instanceLocation === outer.instanceLocation ||
      inner.instanceLocation.startsWith(`${outer.instanceLocation}/`))
  )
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
 * A JSON pointer as the names it addresses. `#`/`''` is the root.
 *
 * `~1` and `~0` are unescaped, because a property really can be called `a/b`
 * and a path that left it escaped would name a field no form has.
 */
function pointerSegments(pointer: string): string[] {
  return pointer
    .replace(/^#/, '')
    .split('/')
    .filter((segment) => segment !== '')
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

/** "a string", "an object" — the article a reader would have used. */
function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`
}

/** The allowed values of an `enum`, as written. */
function allowed(value: unknown, error: string): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry))
  // "Instance does not match any of [\"a\",\"b\"]." — the library prints the
  // list as JSON, which is the one thing in its message worth reading back.
  const found = /\[.*\]/.exec(error)
  if (!found) return []
  try {
    const parsed: unknown = JSON.parse(found[0])
    return Array.isArray(parsed) ? parsed.map((entry) => String(entry)) : []
  } catch {
    return []
  }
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

/** `"object", "boolean"` → `['object', 'boolean']`. */
function quotedIn(message: string): string[] {
  return [...message.matchAll(/"([^"]*)"/g)].map((match) => match[1])
}
