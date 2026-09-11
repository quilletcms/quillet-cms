import type { ErrorObject } from 'ajv'

/**
 * One ajv error as a sentence somebody can act on.
 *
 * ajv's own `message` is a fragment written for a developer reading a stack
 * trace ("must NOT have additional properties", "must match pattern
 * \"^[a-z]+$\""), and §3.2 says the raw error is never exposed: the person
 * reading this is an editor with a form open, and the schema they are failing
 * is one their colleague wrote. So the keyword and its `params` — which are the
 * structured half of the same fact — are rendered here instead.
 *
 * The default is deliberately vague rather than a passed-through ajv string: a
 * keyword we have not written a sentence for is a gap in this table, and
 * "Invalid value." is both honest and safe, where quoting ajv would leak schema
 * internals into a content editor's screen the day someone adds a keyword.
 */
export function humanise(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>
  switch (error.keyword) {
    case 'required':
      return `Missing \`${String(params.missingProperty)}\`.`
    case 'type':
      return `Must be ${article(types(params.type))}.`
    case 'enum':
      return `Use one of: ${list(params.allowedValues).join(', ')}.`
    case 'minLength':
      return `Use at least ${String(params.limit)} characters.`
    case 'maxLength':
      return `Use at most ${String(params.limit)} characters.`
    case 'minimum':
      return `Must be at least ${String(params.limit)}.`
    case 'maximum':
      return `Must be at most ${String(params.limit)}.`
    case 'minItems':
      return `Use at least ${items(params.limit)}.`
    case 'maxItems':
      return `Use at most ${items(params.limit)}.`
    case 'pattern':
      // Never the pattern itself: a regular expression is not an instruction,
      // and the schema author's `title`/`description` is where the rule belongs.
      return 'Does not match the expected format.'
    case 'additionalProperties':
      return `Unknown field \`${String(params.additionalProperty)}\`.`
    // 2020-12's other way of saying the same thing, reached through `allOf` and
    // `if`/`then`: one message, because the distinction is the schema author's
    // and never the editor's.
    case 'unevaluatedProperties':
      return `Unknown field \`${String(params.unevaluatedProperty)}\`.`
    case 'format':
      return `Must be a valid ${String(params.format)}.`
    default:
      return 'Invalid value.'
  }
}

/**
 * The dotted request path the error belongs to: `content.faq.2.answer`.
 *
 * `instancePath` is a JSON pointer into the body, and the body is the request's
 * `content` — so the prefix is fixed and the segments are the pointer's, array
 * indexes and all. The dashboard puts a message under an input by this key, so
 * it has to name the *field*: `required` and `additionalProperties` both report
 * the offending property in `params` and point their `instancePath` at the
 * object holding it, which would file them under the parent —
 * `unevaluatedProperties` behaves the same way.
 */
export function fieldOf(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>
  const segments = ['content', ...pointerSegments(error.instancePath)]
  if (error.keyword === 'required') segments.push(String(params.missingProperty))
  if (error.keyword === 'additionalProperties') segments.push(String(params.additionalProperty))
  if (error.keyword === 'unevaluatedProperties') segments.push(String(params.unevaluatedProperty))
  return segments.join('.')
}

/**
 * A JSON pointer as the names it addresses.
 *
 * `~1` and `~0` are unescaped, because a property really can be called `a/b`
 * and a path that left it escaped would name a field no form has.
 */
function pointerSegments(pointer: string): string[] {
  if (pointer === '') return []
  return pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
}

/** `type` is one name or, for a union, several. */
function types(type: unknown): string {
  const names = Array.isArray(type) ? type.map(String) : [String(type)]
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}

/** "a string", "an object" — the article a reader would have used. */
function article(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`
}

/** The allowed values of an `enum`, as written. */
function list(values: unknown): string[] {
  return Array.isArray(values) ? values.map((value) => String(value)) : []
}

/** "1 item", "2 items" — singular is common enough to be worth getting right. */
function items(limit: unknown): string {
  return `${String(limit)} item${limit === 1 ? '' : 's'}`
}
