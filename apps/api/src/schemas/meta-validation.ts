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
 * `readSchema` strips it as well, and so does the type generator, because a
 * schema stored before this rule existed still has to compile; this is where
 * the author finds out.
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

/** Bounded, and something the engine can actually build. */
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
  }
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
