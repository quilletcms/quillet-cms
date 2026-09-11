import type Ajv2020 from 'ajv/dist/2020'
import type { FieldErrors } from '../common/errors/field-error'
import { createAjv } from './ajv'
import { SCHEMA_NAME_PATTERN } from './schema-key'
import { forEachSchemaNode } from './schema-walk'
import { REF_NEEDS_OBJECT, xQuilletSchema } from './x-quillet'

/**
 * The largest schema we will store, serialised.
 *
 * ajv compiles a schema into JavaScript and runs it: size is the first bound on
 * what an author can make the process do, and 64 KB is a schema with hundreds
 * of properties — far past anything a content type needs.
 */
export const MAX_SCHEMA_BYTES = 64 * 1024

/**
 * The longest a `pattern` may be. A regular expression is the one place an
 * author can still write something pathological inside a small schema, so it is
 * bounded separately from the document.
 */
export const MAX_PATTERN_LENGTH = 256

/** The one dialect this API speaks, and the only `$schema` a schema may declare. */
export const META_SCHEMA_URI = 'https://json-schema.org/draft/2020-12/schema'

export const SCHEMA_TOO_LARGE = 'A schema is at most 64 KB.'
export const WRONG_DIALECT = `Use JSON Schema 2020-12: leave $schema out or set it to ${META_SCHEMA_URI}.`
export const UNREADABLE_SCHEMA = 'This schema could not be read.'
export const ROOT_MUST_BE_OBJECT = 'The root of a schema must be an object.'
export const BAD_REF = 'Reference another schema by name, such as "cta".'
export const PATTERN_TOO_LONG = 'Use at most 256 characters in a pattern.'
export const PATTERN_WILL_NOT_COMPILE = 'This pattern does not compile.'
export const PATTERN_MAY_BACKTRACK =
  'This pattern could take exponential time to match; simplify it.'

/**
 * What a schema carrying an `$id` is told, wherever it carries it.
 *
 * A schema is addressed by its key here and by nothing else, so an `$id` buys
 * an author nothing — and costs somebody a name. Below the root it is the
 * generated types that suffer: the tool names each declaration after `title`,
 * then `$id`, then the key, so a subschema announcing itself as `cta` takes
 * `Cta` from the schema of that name and one announcing itself as `ref` takes
 * `Ref` from the generated file's own reference type.
 *
 * On the root it is worse, which is why it is one rule and one sentence rather
 * than two. ajv resolves a bare `$ref` relative to the enclosing `$id` and
 * registers a schema under both its key and its `$id`: a `page` declaring
 * `$id: "cta"` compiles fine on its own and then makes every *other* schema
 * that names both `page` and `cta` fail to build — so the 422 lands on an
 * innocent schema, naming neither the culprit nor the cause. Refusing it puts
 * the message in front of the person who can act on it.
 *
 * `SchemasService` strips it on the way into ajv as well (`withoutIds`), and so
 * does the type generator, because a schema stored before this rule existed
 * still has to compile; this is where the author finds out.
 */
export const SCHEMA_ID = 'Do not set $id; Quillet names schemas by their key.'

/**
 * One validator for the meta-schema, built once.
 *
 * Safe to share, unlike the per-environment instances `createAjv` exists for:
 * `validateSchema` compiles nothing and registers nothing, so this instance
 * never learns a schema name and cannot confuse one environment's `hero` with
 * another's.
 */
let meta: Ajv2020 | null = null
function metaValidator(): Ajv2020 {
  return (meta ??= createAjv())
}

/**
 * Everything wrong with a schema document's body, or `null` when it is sound.
 *
 * Fields are keyed by the dotted path into the request body
 * (`content.properties.x.pattern`), so the dashboard can put each message
 * beside the thing that caused it. The checks run in order of how fundamental
 * they are and stop at the first stage that finds anything: there is no point
 * telling an author about a `pattern` inside a body that is not a schema at all.
 */
export function validateSchemaDocument(content: unknown): FieldErrors | null {
  const serialised = JSON.stringify(content)
  if (serialised === undefined || Buffer.byteLength(serialised, 'utf8') > MAX_SCHEMA_BYTES) {
    return { content: SCHEMA_TOO_LARGE }
  }

  if (content === null || typeof content !== 'object' || Array.isArray(content)) {
    return { 'content.type': ROOT_MUST_BE_OBJECT }
  }
  if ((content as Record<string, unknown>).type !== 'object') {
    return { 'content.type': ROOT_MUST_BE_OBJECT }
  }

  // Before ajv, because ajv *throws* on a `$schema` it cannot resolve rather
  // than reporting it — an unguarded draft-07 header is a 500 on the PUT, and a
  // 500 on the whole push for one bad entry of a `sync/bulk`.
  const dialect = (content as Record<string, unknown>).$schema
  if (dialect !== undefined && dialect !== META_SCHEMA_URI) {
    return { 'content.$schema': WRONG_DIALECT }
  }

  const ajv = metaValidator()
  let valid: unknown
  try {
    valid = ajv.validateSchema(content)
  } catch {
    // The belt to the braces above: ajv throws for more than one reason, and
    // none of them is worth a 500 on a body the author can still fix.
    return { content: UNREADABLE_SCHEMA }
  }

  // `!== true` rather than falsy: an `$async` schema is answered with a promise,
  // which is truthy and is not a schema this API can compile.
  if (valid !== true) {
    const fields: FieldErrors = {}
    for (const error of ajv.errors ?? []) {
      // `instancePath` is a JSON pointer into the schema being validated, which
      // is exactly the path the author edited.
      const path = error.instancePath.split('/').filter((segment) => segment !== '')
      at(fields, path, sentence(error.message))
    }
    return Object.keys(fields).length > 0 ? fields : { content: 'This is not a valid schema.' }
  }

  const fields: FieldErrors = {}
  checkEverySchemaNode(content, fields)
  return Object.keys(fields).length > 0 ? fields : null
}

/**
 * Files a message under `content.<path>`, first one wins.
 *
 * ajv reports every branch of an `anyOf` it tried, so one mistake arrives as
 * three errors on the same path; the first is the specific one and the ones
 * after it are the wrapper saying the branch failed.
 */
function at(fields: FieldErrors, path: string[], message: string): void {
  const field = ['content', ...path].join('.')
  if (!(field in fields)) fields[field] = message
}

/** ajv's fragment ("must be a string") as something a person reads. */
function sentence(message: string | undefined): string {
  if (!message) return 'This is not valid here.'
  return message.charAt(0).toUpperCase() + message.slice(1) + '.'
}

/**
 * The rules the meta-schema cannot express, at every schema node of a document.
 *
 * The walk itself lives in `schema-walk`, because "which of these keys is a
 * keyword and which is a name the author chose" is the same question the
 * reference reader has to answer, and two copies of it would drift.
 */
function checkEverySchemaNode(content: unknown, fields: FieldErrors): void {
  forEachSchemaNode(content, (object, path) => {
    // The root included: see `SCHEMA_ID`. A root `$id` is not redundant, it is
    // a schema taking a name that is not its own.
    if (object.$id !== undefined) {
      at(fields, [...path, '$id'], SCHEMA_ID)
    }

    const ref = object.$ref
    if (typeof ref === 'string' && !isLocalRef(ref) && !SCHEMA_NAME_PATTERN.test(ref)) {
      at(fields, [...path, '$ref'], BAD_REF)
    }

    if (typeof object.pattern === 'string') {
      checkPattern(object.pattern, [...path, 'pattern'], fields)
    }
    // The keys of `patternProperties` are regular expressions too, and ajv
    // compiles them the same way it compiles a `pattern`.
    const patternProperties = object.patternProperties
    if (patternProperties !== null && typeof patternProperties === 'object') {
      for (const pattern of Object.keys(patternProperties)) {
        checkPattern(pattern, [...path, 'patternProperties', pattern], fields)
      }
    }

    if (object['x-quillet'] !== undefined) {
      checkXQuillet(object['x-quillet'], object.type, [...path, 'x-quillet'], fields)
    }
  })
}

/** A reference within this schema, which needs no name to resolve. */
function isLocalRef(ref: string): boolean {
  return ref === '#' || ref.startsWith('#/')
}

/** Bounded, something the engine can build, and not a trap for the event loop. */
function checkPattern(pattern: string, path: string[], fields: FieldErrors): void {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    at(fields, path, PATTERN_TOO_LONG)
    return
  }
  try {
    // `u`, because that is the flag `unicodeRegExp` compiles with: a pattern
    // that only fails there would pass here and blow up at compile time as a
    // 500 on whoever referenced the schema.
    new RegExp(pattern, 'u')
  } catch {
    at(fields, path, PATTERN_WILL_NOT_COMPILE)
    return
  }
  // Last, because it reads the pattern as a structure and only a pattern that
  // compiles has one.
  if (mayBacktrack(pattern)) at(fields, path, PATTERN_MAY_BACKTRACK)
}

/**
 * Whether a pattern has a shape that can backtrack exponentially.
 *
 * The thing being prevented is not a slow match, it is a match that never
 * comes back: `^(a+)+$` against forty characters and one that does not fit is
 * ~2⁴⁰ attempts, and Node has no way to time a regular expression out — so the
 * *shared* event loop is gone for as long as it runs, every tenant on the pod
 * and not only the project whose schema it is. The length bound above says how
 * big a pattern may be and nothing about how it nests; this is the part that
 * looks at the nesting.
 *
 * Two shapes, both refused without trying to be clever about which instances
 * are genuinely reachable. That is the point of a gate: a schema author holding
 * a pattern they can still rewrite is the only person in the system who can
 * make this cheap.
 *
 * 1. A group under a repetition whose body can match the same text in more than
 *    one way — `(a+)+`, `(a*)*`, `(.*)*`, `(a|aa)+`. The one nesting that is
 *    let through is a group whose every repetition must begin with a fixed
 *    single character, as `( [A-Z][a-z]*)*` must begin with a space: two
 *    repetitions can then never claim the same characters, so there is nothing
 *    to backtrack between.
 * 2. A backreference, anywhere. It re-matches text already consumed, which is
 *    outside what a linear-time engine can express at all — and is the reason a
 *    future move to RE2 would have to refuse these regardless.
 */
export function mayBacktrack(pattern: string): boolean {
  const groups: number[] = []
  let inClass = false

  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '\\') {
      const next = pattern[index + 1]
      if (!inClass && next !== undefined && (isDigit(next) || next === 'k')) return true
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') {
      inClass = true
      continue
    }
    if (char === '(') {
      groups.push(index)
      continue
    }
    if (char !== ')') continue

    const open = groups.pop()
    // Unbalanced is impossible — the pattern compiled — but the walk must not
    // depend on that to stay in bounds.
    if (open === undefined) continue
    if (repeatsMoreThanOnce(pattern, index + 1) && ambiguous(bodyOf(pattern, open, index))) {
      return true
    }
  }
  return false
}

/** `1`–`9`: `\0` is a NUL escape rather than a reference to a group. */
function isDigit(char: string): boolean {
  return char >= '1' && char <= '9'
}

/**
 * Whether the quantifier at `index` can run its atom more than once.
 *
 * `?` and `{0,1}` are not repetition — an optional group is matched or skipped,
 * and there is no second iteration to backtrack into.
 */
function repeatsMoreThanOnce(pattern: string, index: number): boolean {
  const char = pattern[index]
  if (char === '*' || char === '+') return true
  if (char !== '{') return false
  const close = pattern.indexOf('}', index)
  if (close === -1) return false
  const bounds = pattern.slice(index + 1, close).split(',')
  // `{n}` is exact, `{n,}` is unbounded, `{n,m}` takes its upper end.
  const upper = bounds.length === 1 ? bounds[0] : bounds[1]
  if (upper === '') return true
  const max = Number(upper)
  return Number.isFinite(max) && max > 1
}

/** What a group actually matches: its body, without the `(?:`-style prefix. */
function bodyOf(pattern: string, open: number, close: number): string {
  return pattern.slice(open + 1, close).replace(GROUP_PREFIX, '')
}

/** Non-capturing, lookaround and named-group openers. */
const GROUP_PREFIX = /^\?(?::|=|!|<=|<!|<[A-Za-z_$][A-Za-z0-9_$]*>)/

/** The characters that mean something other than themselves. */
const META = '^$.*+?()[]{}|'

/**
 * Whether a repeated body can match the same text in more than one way.
 *
 * An alternation is refused outright: deciding whether two branches can claim
 * the same prefix is the analysis this deliberately does not do. Otherwise the
 * question is only interesting when the body repeats internally — and then the
 * body is safe exactly when each repetition is forced to start on a character
 * the previous one could not have eaten.
 */
function ambiguous(body: string): boolean {
  if (hasTopLevelAlternation(body)) return true
  if (!hasQuantifier(body)) return false
  return !startsWithFixedAtom(body)
}

/** A `|` outside every group and character class of `body`. */
function hasTopLevelAlternation(body: string): boolean {
  let depth = 0
  let inClass = false
  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') inClass = true
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === '|' && depth === 0) return true
  }
  return false
}

/** Any repetition or option anywhere in `body`, at any depth. */
function hasQuantifier(body: string): boolean {
  let inClass = false
  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') {
      inClass = true
      continue
    }
    // `(?` opens a non-capturing group or a lookaround; its `?` is syntax
    // rather than a quantifier.
    if (char === '(' && body[index + 1] === '?') {
      index += 1
      continue
    }
    if (char === '*' || char === '+' || char === '?' || char === '{') return true
  }
  return false
}

/**
 * Whether `body` begins with exactly one character it always has to consume.
 *
 * The disambiguator: with one in front, the second repetition of a body cannot
 * begin where the first one could have ended, so there is no choice for the
 * engine to explore. A leading atom that is itself optional or repeated, an
 * anchor, a group, or an escape whose width this does not care to work out
 * (`\u{…}`, `\p{…}`) all count as no disambiguator at all.
 */
function startsWithFixedAtom(body: string): boolean {
  const first = body[0]
  if (first === undefined) return false

  let after: number
  if (first === '[') {
    after = classEnd(body)
    if (after === -1) return false
  } else if (first === '\\') {
    const next = body[1]
    // Zero-width: a word boundary consumes nothing, so it separates nothing.
    if (next === undefined || next === 'b' || next === 'B') return false
    after = 2
  } else if (!META.includes(first)) {
    after = 1
  } else {
    return false
  }

  const quantifier = body[after]
  return !(quantifier === '*' || quantifier === '+' || quantifier === '?' || quantifier === '{')
}

/** The index just past the `]` of the class `body` opens with, or `-1`. */
function classEnd(body: string): number {
  for (let index = 1; index < body.length; index++) {
    if (body[index] === '\\') {
      index += 1
      continue
    }
    if (body[index] === ']') return index + 1
  }
  return -1
}

/** The extension keyword's shape, and the one rule that spans two keywords. */
function checkXQuillet(
  value: unknown,
  siblingType: unknown,
  path: string[],
  fields: FieldErrors,
): void {
  const parsed = xQuilletSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    at(fields, [...path, ...issue.path.map(String)], issue.message)
    return
  }
  if (parsed.data.ref !== undefined && siblingType !== 'object') {
    at(fields, path, REF_NEEDS_OBJECT)
  }
}
