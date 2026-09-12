import type { ErrorObject, ValidateFunction } from 'ajv'
import type { FieldErrors } from '../common/errors/field-error'
import { COMPONENT_KEY } from './composition'
import { fieldOf, humanise } from './humanise'

/**
 * How many failing paths one answer names.
 *
 * `allErrors` is on because an editor fixing a form wants every field named at
 * once, but a body of a thousand wrong fields would otherwise produce a
 * thousand-entry error map nobody reads and every proxy has to carry. Fifty is
 * a form nobody could fill in wrongly by accident.
 */
export const MAX_FIELDS = 50

/**
 * The longest string a body may hold, anywhere in it.
 *
 * A bound on *input*, and only on input: it caps the polynomial work a
 * well-behaved `pattern` does on a large field, and it is the reason a 10 MB
 * body never reaches a regular expression at all. It is **not** what stops a
 * catastrophically backtracking pattern — that is exponential in the length of
 * the input, so forty characters is already unrecoverable and no budget a
 * content field could live inside would help. Node cannot time a regular
 * expression out, so the blast radius there is the shared event loop.
 *
 * What bounds *that* is the gate: `meta-validation` refuses a pattern longer
 * than 256 characters, one that will not build under `unicodeRegExp`, and one
 * whose shape can backtrack exponentially — a repetition over something that
 * can match the same text twice, and any backreference. This budget sits behind
 * that and is about size.
 *
 * 64 KB is a long article's worth of prose in one field.
 */
export const MAX_STRING_LENGTH = 64 * 1024

/** What a string over the budget is told, wherever it is found. */
export const STRING_TOO_LONG = `Use at most ${MAX_STRING_LENGTH} characters.`

/**
 * A body checked against one compiled schema, or `null` when it is sound.
 *
 * The budget runs *before* ajv rather than as one more keyword, because the
 * whole point of it is that ajv must never be handed the string: a `pattern`
 * check on a 10 MB field is the failure being prevented, not one to report
 * afterwards.
 */
export function validateBody(validator: ValidateFunction, content: unknown): FieldErrors | null {
  const oversized = oversizedStrings(content)
  if (oversized) return oversized
  if (validator(content)) return null
  return fieldsFrom(validator.errors)
}

/**
 * Every string in the body that is past the budget, keyed by its path, or
 * `null` when none is.
 *
 * All of them rather than the first, for the same reason `allErrors` is on: a
 * push whose every body carries one oversized field should say so once.
 */
export function oversizedStrings(content: unknown): FieldErrors | null {
  const fields: FieldErrors = {}
  walk(content, ['content'], fields)
  return Object.keys(fields).length > 0 ? fields : null
}

/** The walk itself: depth-first, stopping once the cap is reached. */
function walk(node: unknown, path: string[], fields: FieldErrors): void {
  if (Object.keys(fields).length >= MAX_FIELDS) return
  if (typeof node === 'string') {
    if (node.length > MAX_STRING_LENGTH) fields[path.join('.')] = STRING_TOO_LONG
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, [...path, String(index)], fields))
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    walk(value, [...path, name], fields)
  }
}

/**
 * The instance paths a `oneOf` failed at, which is where a block list reports.
 *
 * A pre-pass rather than a lookahead, because ajv reports depth-first: the
 * branches' own errors arrive *before* the wrapper that says the branch set
 * failed, so nothing can be decided about one without having seen all of them.
 */
function wrappedByOneOf(errors: ErrorObject[] | null | undefined): Set<string> {
  const paths = new Set<string>()
  for (const error of errors ?? []) {
    if (error.keyword === 'oneOf') paths.add(error.instancePath)
  }
  return paths
}

/**
 * Whether this error is a rejected block-list branch complaining about the
 * name the block gave.
 *
 * The injection (§4.2) puts `_component: { const: "<own name>" }` on every
 * component, so a block list of three components refuses a correctly named
 * block *twice* — once per branch that is not the one named — and each
 * refusal is a `const` on the block's `_component`. Filed by instance path
 * those land on the one control the editor got right and cannot fix.
 *
 * The wrapper is the message that belongs to that path: `humanise`'s `oneOf`
 * case already names every component the list allows and says to pick one. So
 * a `const` on a `_component` under a failed `oneOf` is dropped, and a `const`
 * anywhere else — a `_component` at the root of a body, a genuine `const`
 * field, either of them inside a `oneOf` — is reported as it always was.
 */
function isRejectedBranchMarker(error: ErrorObject, wrapped: Set<string>): boolean {
  if (error.keyword !== 'const') return false
  const suffix = `/${COMPONENT_KEY}`
  if (!error.instancePath.endsWith(suffix)) return false
  return wrapped.has(error.instancePath.slice(0, -suffix.length))
}

/**
 * ajv's errors as the field map the dashboard renders.
 *
 * First message per path wins and the rest are dropped: a single mistake inside
 * an `anyOf` arrives as one specific error and one wrapper saying the branch
 * failed, and the specific one is always first.
 */
export function fieldsFrom(errors: ErrorObject[] | null | undefined): FieldErrors {
  const fields: FieldErrors = {}
  const wrapped = wrappedByOneOf(errors)
  for (const error of errors ?? []) {
    if (isRejectedBranchMarker(error, wrapped)) continue
    const field = fieldOf(error)
    if (field in fields) continue
    if (Object.keys(fields).length >= MAX_FIELDS) break
    fields[field] = humanise(error)
  }
  // A validator that answered `false` with nothing to say is not something ajv
  // does, but a body refused without a reason is the one answer a form cannot
  // render at all.
  if (Object.keys(fields).length === 0) fields.content = 'This body does not match its schema.'
  return fields
}
