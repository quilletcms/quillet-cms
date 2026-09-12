import type { ErrorObject } from 'ajv'
import { COMPONENT_KEY, SAY_WHICH_COMPONENT } from './composition'

export { SAY_WHICH_COMPONENT }

/** What a body that matched none of a `oneOf`'s branches is told. */
export const NO_SHAPE_MATCHED = 'This value does not match any of the allowed shapes.'

/** What a block that could be any of several components is told. */
export const mustBeOneOf = (names: string[]): string =>
  `Must be one of: ${names.join(', ')} — say which with \`${COMPONENT_KEY}\`.`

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
      // The marker is the compiler's, required only on a block of a list that
      // names several components (§4.2), so its absence is not a field the
      // author forgot — it is the list asking which of its components this is.
      return params.missingProperty === COMPONENT_KEY
        ? SAY_WHICH_COMPONENT
        : `Missing \`${String(params.missingProperty)}\`.`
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
    // Reachable because of the injection (§4.2): a body that carries
    // `_component` has to name the schema it is being checked against, and the
    // name is both the rule and the fix, so the sentence is the value itself.
    // `validate.ts` is what keeps a *block list*'s rejected branch from
    // reporting this against a name that was right.
    case 'const':
      return `Must be \`${String(params.allowedValue)}\`.`
    case 'oneOf': {
      // A block list is the one place a `oneOf` is legal (§4.2), so its
      // branches are bare component names and the sentence can name them —
      // which is also the fix: the item has to say which one it is. `verbose`
      // is what puts the node on the error; anything else falls back.
      const names = blockNamesOf(error)
      return names.length > 0 ? mustBeOneOf(names) : NO_SHAPE_MATCHED
    }
    default:
      return 'Invalid value.'
  }
}

/**
 * The components a failed `oneOf` was choosing between, or nothing.
 *
 * Read from the schema node ajv attached rather than from `params`, which
 * carries only which branches passed. Every branch has to be a bare name for
 * the list to mean anything: a `oneOf` of inline objects is refused on save
 * (§4.2) but a body stored before that rule existed still has to produce a
 * sentence rather than a half-written one.
 *
 * A `#/$defs/` prefix is stripped if one ever arrives. Nothing produces it
 * today — every schema this API compiles names its components bare — so this
 * is a pointer-shaped wrapper's *hypothetical* form, not a caller's: if one is
 * ever validated here, the reader answers with names rather than pointers.
 */
function blockNamesOf(error: ErrorObject): string[] {
  const branches = (error as { parentSchema?: { oneOf?: unknown } }).parentSchema?.oneOf
  if (!Array.isArray(branches)) return []
  const names = branches.map((branch) =>
    branch !== null && typeof branch === 'object' && !Array.isArray(branch)
      ? (branch as { $ref?: unknown }).$ref
      : undefined,
  )
  return names.every((name): name is string => typeof name === 'string')
    ? names.map((name) => name.replace(/^#\/\$defs\//, ''))
    : []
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
  // …except the marker, which the block itself has to supply: the author
  // never wrote a `_component` input and cannot be pointed at one.
  if (error.keyword === 'required' && params.missingProperty !== COMPONENT_KEY) {
    segments.push(String(params.missingProperty))
  }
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
