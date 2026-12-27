import type Ajv2020 from 'ajv/dist/2020'
import type { FieldErrors } from '../common/errors/field-error'
import { createAjv } from './ajv'
import { COMPONENT_KEY } from './composition'
import { placeholderProblem } from './placeholders'
import { SCHEMA_NAME_PATTERN } from './schema-key'
import { bareRefsIn, forEachSchemaNode } from './schema-walk'
import {
  ACCEPT_IS_A_MIME_TYPE,
  ACCEPT_NEEDS_ONE,
  acceptAtMost,
  isFileWidget,
  LANGUAGE_CHOICES,
  MAX_ACCEPT_ENTRIES,
  MAX_BYTES_AT_LEAST_ONE,
  MAX_BYTES_IS_WHOLE,
  OBJECT_WIDGETS,
  PLACEHOLDER_NAME_INVALID,
  placeholdersAtMost,
  REF_NEEDS_OBJECT,
  ROLE_CHOICES,
  SCHEMA_FORMATS,
  WIDGET_CHOICES,
  xQuilletSchema,
  type Role,
  type Widget,
} from './x-quillet'

// Re-exported so every sentence the gate can answer with is importable from
// the gate: these are the zod messages of the keyword's own shapes — the
// enums, and the two file settings §8.2 gives a grammar to — and a caller
// asserting on one should not have to know which of the two files it was
// declared in.
export {
  ACCEPT_IS_A_MIME_TYPE,
  ACCEPT_NEEDS_ONE,
  acceptAtMost,
  LANGUAGE_CHOICES,
  MAX_ACCEPT_ENTRIES,
  MAX_BYTES_AT_LEAST_ONE,
  MAX_BYTES_IS_WHOLE,
  PLACEHOLDER_NAME_INVALID,
  placeholdersAtMost,
  ROLE_CHOICES,
  WIDGET_CHOICES,
}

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

/** The longest a component's title may be (§2.1: 1–80 characters). */
export const MAX_TITLE_LENGTH = 80

/** The longest a component's description may be (§2.1: 0–500 characters). */
export const MAX_DESCRIPTION_LENGTH = 500

export const TITLE_TOO_LONG = `Use at most ${MAX_TITLE_LENGTH} characters.`
export const DESCRIPTION_TOO_LONG = `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`

/**
 * What an empty root `title` is told.
 *
 * The spec bounds the title at 1–80 characters and does not word the lower
 * end, so this plan does: absent is a component the dashboard labels by its
 * name, and an empty string is a title somebody deleted half of.
 */
export const EMPTY_TITLE = 'Enter a title, or leave it out.'

export const PREVIEW_IS_ROOT = "preview is a setting of the component's root."
export const PREVIEW_MUST_BE_TEXT = 'The preview field must be a text field.'
export const notAField = (name: string): string => `"${name}" is not a field of this component.`
export const notAFieldOfObject = (name: string): string =>
  `"${name}" is not a field of this object.`
export const listedTwice = (name: string): string => `"${name}" is listed twice.`
export const missingFromOrder = (name: string): string => `List every field: "${name}" is missing.`
export const ORDER_NEEDS_PROPERTIES = 'order belongs on an object with properties.'
export const SINGLETON_IS_ROOT = "singleton is a setting of the component's root."
export const CODE_NEEDS_LANGUAGE = 'code needs a language.'

/** What a `page` below the root is told. */
export const PAGE_IS_ROOT = "page is a setting of the component's root."

/**
 * What a `role` on the root is told.
 *
 * The mirror of `PAGE_IS_ROOT`, and the pair is the point: `page` describes the
 * component and `role` describes one of its fields, so each is wrong in exactly
 * the place the other is right.
 */
export const ROLE_IS_FIELD = 'role is a setting of a field.'

/**
 * What `heading`, `eyebrow` or `body` on something that is not text is told.
 *
 * Named after the role rather than sharing one sentence, because the author is
 * looking at the word they wrote: "A heading field must be a text field." says
 * which of the three they should be reconsidering.
 */
export const roleNeedsText = (role: string): string => `A ${role} field must be a text field.`

/** What `media` on a field that holds no file is told. */
export const ROLE_MEDIA_NEEDS_FILE = 'A media field must be an image, video or file field.'

/** What `action` on something that is neither a link nor a URL is told. */
export const ROLE_ACTION_NEEDS_LINK =
  'An action field must be a link field, or a text field with format "uri".'

/** What `seo` on anything but a group is told. */
export const ROLE_SEO_NEEDS_GROUP = 'An seo field must be a group of fields.'

/**
 * What a property that is both a reference and a widget is told.
 *
 * §8.1's `widget` row ends "`ref` and a widget on one property stay refused",
 * which describes behaviour that never existed — nothing refused them before
 * this, so the sentence had to be minted (an orchestrator ruling, recorded in
 * this task's report; Task 7's spec pass rewords "stay refused" to "are
 * refused"). A reference points at another document and a widget draws a value
 * in this one: a property asking for both hands the dashboard a Reference
 * picker and a media control for one field, and §3.8's round trip would have to
 * guess which the author meant.
 *
 * The article is chosen rather than fixed, because the sentence is read by a
 * person: `image` is the one widget in the list that takes `an`, and a rule
 * about the first letter keeps that true of whatever the list gains next.
 */
export const refOrWidget = (widget: string): string =>
  `A field is either a reference or ${articleFor(widget)} ${widget} field, not both.`

/** `a` or `an`, by the sound the word starts with. */
function articleFor(word: string): string {
  return 'aeiou'.includes(word.charAt(0).toLowerCase()) ? 'an' : 'a'
}

/**
 * What a root `x-quillet.translatable` is told.
 *
 * §8.1 places the flag on "any property" and words no refusal for anywhere
 * else, so this is the plan's own sentence (an orchestrator ruling). The root
 * is not a property: §5 gives the flag no meaning there, and a component marked
 * whole is one somebody meant to mark a field of — which is worth saying while
 * they still have it open, because the alternative is a flag the translation
 * view silently never reads. It names both halves of what the flag does, since
 * `false` is the value an author actually writes.
 */
export const TRANSLATABLE_IS_FIELD = 'Only a field can be translatable or shared.'
export const LANGUAGE_NEEDS_CODE = 'language needs widget "code".'

/**
 * What an `accept` or a `maxBytes` somewhere other than a file field is told.
 *
 * File storage's §8.2 gave the two keys their meaning — the MIME types an
 * upload may have and the bytes it may weigh — and no task placed them, so
 * this is the plan's own sentence (an orchestrator ruling), worded like
 * `LANGUAGE_NEEDS_CODE` because it is the same kind of fact: a key that means
 * nothing without the widget it belongs to. On a `link`, a `richtext` or a
 * group they are settings for an upload that never happens, which the
 * dashboard silently will not draw and nothing will ever enforce.
 *
 * Parameterised by the key so each one is reported under itself: an author who
 * wrote both is holding two mistakes in two inputs.
 */
export const fileSettingNeedsWidget = (key: string): string =>
  `${key} needs widget "image", "video" or "file".`

/**
 * What a `template` on anything but text is told.
 *
 * A template is a sentence with holes in it, so a number or an object has no
 * text for its placeholders to sit in.
 */
export const TEMPLATE_NEEDS_STRING = 'A template field is text: set type to string.'

/**
 * What `placeholders` without a widget that reads them is told.
 *
 * Worded for both widgets that read the key.
 */
export const PLACEHOLDERS_NEED_WIDGET = 'Only a template or a plural field declares placeholders.'

/**
 * What a `plural` that describes its own body is told.
 *
 * A plural's keys are its locale's plural forms (`one`, `few`, `other`…), and
 * which forms there are depends on the row's locale, which a schema does not
 * know — so the forms are the widget's to define, checked per row, and any
 * `properties`, `required` or `additionalProperties` written beside it would
 * be a second, locale-blind answer to the same question. Names the keyword
 * found, the first of the three when there are several.
 */
export const pluralDefinesItsShape = (keyword: string): string =>
  `A plural field defines its own forms: remove ${keyword}.`

/**
 * What a `plural` on a component's root is told.
 *
 * The root is the component, not a field of it: the merge takes a translation's
 * body key by key and the forms check walks the fields, so a root plural would
 * be checked by nothing and fall back form by form — the mix the widget exists
 * to rule out. Worded like `TRANSLATABLE_IS_FIELD`, the same kind of fact.
 */
export const PLURAL_IS_FIELD = 'Only a field can be a plural.'

/**
 * What a plural marked `translatable: false` is told.
 *
 * A shared field is the default locale's value in every locale, and a
 * plural's forms are the default locale's grammar: `uk-UA` would be served
 * `one` and `other`, refused its own four forms, and told nothing in
 * `_meta.fallbacks`. Reported under the flag, which is the thing to remove.
 */
export const PLURAL_IS_TRANSLATED = 'A plural field is written in each locale: remove translatable.'

/**
 * What a plural inside a group marked `translatable: false` is told.
 *
 * The flag is inherited by every field below the group (`schema-paths`), so
 * the plural is shared exactly as if it carried the flag itself. Reported
 * under the plural's widget, because the flag that causes it is on another
 * field the author may still want shared. A list in between ends the rule:
 * a list merges and falls back whole, and nothing in it is shared.
 */
export const PLURAL_INSIDE_SHARED =
  'A plural field cannot sit inside a field that is not translatable.'

/**
 * The keywords a plural leaves to the widget.
 *
 * Every keyword that says which keys an object has: `properties` and
 * `required` name them, and `additionalProperties` says what else may appear.
 */
const PLURAL_SHAPE_KEYWORDS = ['properties', 'required', 'additionalProperties'] as const

/** The object rule file storage stated, widened by `video` and `link` (§8.1). */
export const WIDGET_NEEDS_OBJECT = 'An image, video, file or link property must have type "object".'

/**
 * Every keyword whose presence puts part of a body somewhere the write path
 * cannot look.
 *
 * The gate and the walk have to agree by construction, and this list is the
 * agreement. `schema-paths`'s descent is the *only* thing that finds a rich
 * text field, a link, a typed reference or a group: it goes through
 * `properties`, `prefixItems`, `items`, a `oneOf` of components and a bare
 * `$ref` — wherever they appear and whatever else appears beside them — and it
 * stops at anything else. Stopping is safe only if nothing can be *below* the
 * stop — and every keyword here puts something below it. A
 * `richtext` field under an `anyOf` was saved, published and served with its
 * `<script>` intact for exactly that reason: no gate could see the field, so
 * the sanitiser had no path to rewrite (an orchestrator ruling — close the
 * class, not the keyword).
 *
 * §3.7 already calls all of them form-uneditable, so nothing here narrows what
 * the builder can write; what changes is that a *hand-written* schema carrying
 * one is refused rather than stored and quietly half-enforced. The dashboard's
 * own `simple-schema.ts` words the sentence, and this is the same sentence:
 * one shape, one explanation, wherever a person meets it.
 *
 * `oneOf` is absent because the walk does go through it — as a list of bare
 * component names, which `BLOCKS_BY_NAME` refuses anything but.
 * `additionalProperties` is absent because the rule there is about its
 * *value*, and `$ref` because the rule is about its form; both are just below.
 */
export const UNWALKABLE_KEYWORDS = [
  'anyOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'contains',
  'dependentSchemas',
  'dependentRequired',
  'propertyNames',
  'patternProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  '$anchor',
  '$dynamicAnchor',
  '$dynamicRef',
  '$recursiveAnchor',
  '$recursiveRef',
] as const

/**
 * What a keyword the walk cannot go through is told.
 *
 * The dashboard's `unsupportedKeyword` (`simple-schema.ts`), word for word and
 * by the spec's instruction (§3.7): the keyword itself is the one word that
 * makes the sentence actionable, and a person who meets this shape in the
 * builder and in a 422 should be told the same thing about it.
 */
export const unsupportedKeyword = (keyword: string): string =>
  `Schemas using ${keyword} are not editable as a form yet.`

/**
 * What an `additionalProperties` that is not `false` is told.
 *
 * The dashboard's `REASONS.openProperties`, unchanged. Named by shape rather
 * than by keyword because here the *value* is the rule: `false` is what every
 * component the builder writes carries, so "schemas using additionalProperties
 * are not editable" would be false of nearly all of them. An open object is a
 * body with fields the schema never named, which is precisely a value at a
 * path the walk cannot report.
 */
export const OPEN_PROPERTIES =
  'Schemas with pattern properties or open additional properties are not editable as a form yet.'

export const BAD_DEFAULT = "The default must satisfy the field's own rules."
export const NO_DEFAULT_HERE = 'This kind of field cannot have a default.'
export const COMPONENT_RESERVED = '`_component` is reserved for block lists.'
export const BLOCKS_BY_NAME = 'A block list may only list components by name.'

/**
 * What a `format` outside the engine's allow-list is told.
 *
 * Refused here rather than at compile, which is where `strict` bit before: an
 * unregistered format is a perfectly valid *document* by the meta-schema, so it
 * was stored and then turned every save of every document under the schema into
 * "This schema does not compile" — a sentence about ajv, shown to whoever
 * referenced it. The rule is the same six formats §8.1 keeps; only the moment
 * and the wording move.
 */
export const FORMAT_CHOICES = `Choose one of: ${SCHEMA_FORMATS.join(', ')}.`

/**
 * One validator for the meta-schema, built once.
 *
 * Safe to share, unlike the per-environment instances `createAjv` exists for:
 * `validateSchema` compiles nothing and registers nothing, so this instance
 * never learns a schema name and cannot confuse one environment's `hero` with
 * another's. `checkDefault` is the one thing here that *compiles*, which is
 * why it goes to such lengths to leave nothing behind.
 *
 * Exported for that reason alone: "this instance holds nothing it did not start
 * with" is the invariant, and a test can only assert it by looking.
 */
let meta: Ajv2020 | null = null
export function metaValidator(): Ajv2020 {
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

  // Before ajv, because they are rules about two named keywords and read
  // better first; after the root-object check, because a body that is not an
  // object has no title of its own to bound.
  const root = content as Record<string, unknown>
  const rootFields: FieldErrors = {}
  if (typeof root.title === 'string') {
    if (root.title.length === 0) rootFields['content.title'] = EMPTY_TITLE
    else if (root.title.length > MAX_TITLE_LENGTH) rootFields['content.title'] = TITLE_TOO_LONG
  }
  if (typeof root.description === 'string' && root.description.length > MAX_DESCRIPTION_LENGTH) {
    rootFields['content.description'] = DESCRIPTION_TOO_LONG
  }
  if (Object.keys(rootFields).length > 0) return rootFields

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
  checkPluralsOutsideSharedGroups(root, [], false, fields)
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

    // A pointer included, which used to be allowed: the walk resolves a `#/…`
    // only inside the document it points into, and §3.7 calls it
    // form-uneditable — so the one form of reference this API understands
    // everywhere is a component's name. `BAD_REF` already said exactly that.
    const ref = object.$ref
    if (typeof ref === 'string' && !SCHEMA_NAME_PATTERN.test(ref)) {
      at(fields, [...path, '$ref'], BAD_REF)
    }

    // The class, not the keyword: anything with a subschema the descent cannot
    // reach hides every field below it from every gate on the write path.
    for (const keyword of UNWALKABLE_KEYWORDS) {
      if (object[keyword] !== undefined) {
        at(fields, [...path, keyword], unsupportedKeyword(keyword))
      }
    }
    if (object.additionalProperties !== undefined && object.additionalProperties !== false) {
      at(fields, [...path, 'additionalProperties'], OPEN_PROPERTIES)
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

    // `_component` is the API's, injected into the compiled copy (§4.2), so an
    // author's property of that name would be a field every block-list item
    // silently overwrites. Refused by *name* rather than by position: it is
    // reserved on every embedded object, not only inside a block list.
    if (isPropertyMap(object.properties) && COMPONENT_KEY in object.properties) {
      at(fields, [...path, 'properties', COMPONENT_KEY], COMPONENT_RESERVED)
    }

    // A `oneOf` may only list bare component names, wherever it sits (§4.2).
    // Checked here rather than in the form rule because the dashboard's
    // verdict is advisory and this is a refusal: an inline branch is a body no
    // form can draw and no `_component` can decide between.
    //
    // Every position, not only `items`, and that is the whole point of the
    // rule: the write path's walk reads a `oneOf` by its branches' names — it
    // is how a block is sorted into the component whose rules it is under —
    // and a branch set it cannot name is a node it has to stop at. Stopping
    // there silently turned the sanitiser, the link check, the reference
    // typing and the group check off for every field below it (an
    // orchestrator ruling). The sentence is the block list's, because the
    // shape is the same shape wherever it is written.
    if (Array.isArray(object.oneOf)) {
      object.oneOf.forEach((entry, index) => {
        if (!isBareComponentRef(entry)) {
          at(fields, [...path, 'oneOf', String(index)], BLOCKS_BY_NAME)
        }
      })
    }

    // A `format` the engine does not register would be a rule that never runs
    // (and, under `strict`, a compile failure blamed on the wrong person).
    if (typeof object.format === 'string' && !SCHEMA_FORMATS.includes(object.format as never)) {
      at(fields, [...path, 'format'], FORMAT_CHOICES)
    }

    checkDefault(object, [...path], fields)

    if (object['x-quillet'] !== undefined) {
      checkXQuillet(object['x-quillet'], object, [...path, 'x-quillet'], fields, path.length === 0)
    }
  })
}

/** A map from a name the author chose to a subschema, as `properties` is. */
function isPropertyMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** `{ "$ref": "hero" }` and nothing else: what a block list may list. */
function isBareComponentRef(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  const ref = (value as { $ref?: unknown }).$ref
  return keys.length === 1 && typeof ref === 'string' && SCHEMA_NAME_PATTERN.test(ref)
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
 *    single character *that the rest of the body cannot also consume*, as
 *    `( [A-Z][a-z]*)*` must begin with a space and holds no other space: two
 *    repetitions can then never claim the same characters, so there is nothing
 *    to backtrack between. The second half of that is not a detail — `(aa*)+`
 *    begins with a fixed `a` and is exponential anyway, because the `a*` behind
 *    it can eat the `a` the next repetition would have started on.
 * 2. A backreference, anywhere. It re-matches text already consumed, which is
 *    outside what a linear-time engine can express at all — and is the reason a
 *    future move to RE2 would have to refuse these regardless.
 *
 * **This is a denylist, and should be read as one.** It refuses the shapes
 * somebody thought of; the 2026-09-15 review found one that nobody had
 * (`(aa*)+`, fixed above), and the next one is refused by nothing here. The
 * engine-level fix — Ajv compiling every `pattern` with RE2 — is written up in
 * `docs/regex-engine.md`, including what it would break, which is why it has
 * not simply been done.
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
  const lead = leadingAtom(body)
  if (!lead) return true
  // A fixed atom in front only separates repetitions if nothing *behind* it can
  // consume the same character. `(aa*)+` has both — a fixed `a`, and an `a*`
  // that can eat one too — so a second repetition can still begin where the
  // first could have stopped, which is the whole exponential shape.
  return reachesInto(body.slice(lead.end), lead.ranges)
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

/** A span of code points some atom can match, inclusive at both ends. */
type Range = [low: number, high: number]

/**
 * What one atom can match: its spans, or `null` for "not worked out".
 *
 * `null` is the conservative answer and always ends in a refusal — a negated
 * class, a property escape, a code-point escape. Membership of those is a
 * computation this deliberately does not do, and a gate that guessed would be
 * guessing in the direction that costs the shared event loop.
 */
type Charset = Range[] | null

/** `\d`, and the digits of every class that spells one out. */
const DIGIT_RANGES: Range[] = [[0x30, 0x39]]

/** `\w`: ASCII letters, digits and the underscore. */
const WORD_RANGES: Range[] = [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
]

/** `\s`, as ECMAScript defines it — the Unicode spaces included. */
const SPACE_RANGES: Range[] = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
]

/**
 * The one character `body` always has to consume first, and where it ends.
 *
 * The disambiguator, when there is one: with a fixed atom in front, a
 * repetition has a definite place to start. `null` when there is no such atom
 * — an anchor, a group, a bare metacharacter, a zero-width escape, or an atom
 * that is itself optional or repeated — and `null` too when what it matches is
 * not worked out, because `ambiguous` cannot compare a set it does not have.
 */
function leadingAtom(body: string): { ranges: Range[]; end: number } | null {
  const first = body[0]
  if (first === undefined) return null

  let ranges: Charset
  let after: number
  if (first === '[') {
    after = classEnd(body)
    if (after === -1) return null
    ranges = classRanges(body.slice(0, after))
  } else if (first === '\\') {
    const next = body[1]
    // Zero-width: a word boundary consumes nothing, so it separates nothing.
    if (next === undefined || next === 'b' || next === 'B') return null
    after = 2
    ranges = escapeRanges(next)
  } else if (!META.includes(first)) {
    after = 1
    ranges = [[first.codePointAt(0)!, first.codePointAt(0)!]]
  } else {
    return null
  }

  const quantifier = body[after]
  if (quantifier === '*' || quantifier === '+' || quantifier === '?' || quantifier === '{') {
    return null
  }
  return ranges === null ? null : { ranges, end: after }
}

/**
 * Whether anything in `rest` can consume a character `lead` can consume.
 *
 * Every atom counts, at any depth and whether or not it is quantified: working
 * out which positions a repetition boundary can actually fall on is the
 * analysis this does not do, and the cheap conservative answer is the one a
 * schema author can act on — they are holding a pattern they can still
 * rewrite. An atom whose membership is `null` counts as reaching, because it
 * might.
 */
function reachesInto(rest: string, lead: Range[]): boolean {
  for (let index = 0; index < rest.length; index++) {
    const char = rest[index]
    if (char === '[') {
      const end = classEnd(rest.slice(index))
      if (end === -1) return true
      if (overlaps(classRanges(rest.slice(index, index + end)), lead)) return true
      index += end - 1
      continue
    }
    if (char === '\\') {
      const next = rest[index + 1]
      if (next === undefined) return true
      // A word boundary consumes nothing, so it can claim nothing.
      if (next !== 'b' && next !== 'B' && overlaps(escapeRanges(next), lead)) return true
      index += 1
      continue
    }
    // Anything at all, so it reaches whatever `lead` is.
    if (char === '.') return true
    if (char === '(') {
      // `(?:`, `(?=`, `(?<name>`: syntax, not characters to be matched. The
      // body inside is walked like the rest of it.
      const prefix = GROUP_PREFIX.exec(rest.slice(index + 1))
      if (prefix) index += prefix[0].length
      continue
    }
    if (char === '{') {
      // `{2,3}` is a count, and its digits are not atoms. A brace that does not
      // spell a count is a literal one, which `lead` can never be — `{` is in
      // `META`, so `leadingAtom` refused it.
      const close = rest.indexOf('}', index)
      if (close !== -1 && /^\d*(?:,\d*)?$/.test(rest.slice(index + 1, close))) index = close
      continue
    }
    // The rest of the syntax: anchors, quantifiers, the closers.
    if ('^$*+?)|'.includes(char)) continue
    if (overlaps([[char.codePointAt(0)!, char.codePointAt(0)!]], lead)) return true
  }
  return false
}

/** Whether `set` and `lead` share a code point. `null` might, so it does. */
function overlaps(set: Charset, lead: Range[]): boolean {
  if (set === null) return true
  return set.some(([low, high]) =>
    lead.some(([leadLow, leadHigh]) => low <= leadHigh && leadLow <= high),
  )
}

/**
 * What the class `text` — `[a-z]`, `[ab]`, `[\d_]` — can match.
 *
 * A negated class is `null` rather than its complement: "everything but these"
 * overlaps almost anything, and spelling that out as ranges would be a lot of
 * arithmetic to reach the answer `null` already gives.
 */
function classRanges(text: string): Charset {
  if (text[1] === '^') return null

  const ranges: Range[] = []
  let index = 1
  while (index < text.length && text[index] !== ']') {
    const low = memberAt(text, index)
    if (!low) return null
    index = low.end
    // `a-z`, but only when both ends are single characters and the `-` is not
    // the last thing in the class (where it is a literal dash).
    if (text[index] === '-' && text[index + 1] !== ']' && index + 1 < text.length) {
      const high = memberAt(text, index + 1)
      if (!high || !single(low.ranges) || !single(high.ranges)) return null
      ranges.push([low.ranges[0][0], high.ranges[0][1]])
      index = high.end
      continue
    }
    ranges.push(...low.ranges)
  }
  return ranges
}

/** One member of a character class, and where it ends. */
function memberAt(text: string, index: number): { ranges: Range[]; end: number } | null {
  if (text[index] === '\\') {
    const next = text[index + 1]
    if (next === undefined) return null
    const ranges = escapeRanges(next)
    return ranges === null ? null : { ranges, end: index + 2 }
  }
  const code = text.codePointAt(index)
  if (code === undefined) return null
  return { ranges: [[code, code]], end: index + String.fromCodePoint(code).length }
}

/** Whether `ranges` is exactly one code point, as a range's end has to be. */
function single(ranges: Range[]): boolean {
  return ranges.length === 1 && ranges[0][0] === ranges[0][1]
}

/** What the escape `\<char>` can match, or `null` where that is not worked out. */
function escapeRanges(char: string): Charset {
  switch (char) {
    case 'd':
      return DIGIT_RANGES
    case 'w':
      return WORD_RANGES
    case 's':
      return SPACE_RANGES
    case 'n':
      return [[0x0a, 0x0a]]
    case 'r':
      return [[0x0d, 0x0d]]
    case 't':
      return [[0x09, 0x09]]
    case 'f':
      return [[0x0c, 0x0c]]
    case 'v':
      return [[0x0b, 0x0b]]
    // The negated forms, the property and code-point escapes, and a digit —
    // which is an octal escape inside a class and a backreference outside one,
    // and `mayBacktrack` has already refused the latter.
    case 'D':
    case 'W':
    case 'S':
    case 'p':
    case 'P':
    case 'u':
    case 'x':
    case 'c':
      return null
    default: {
      if (char >= '0' && char <= '9') return null
      // An escaped metacharacter is the metacharacter itself.
      const code = char.codePointAt(0)!
      return [[code, code]]
    }
  }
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

/**
 * A `default` has to be a value the field would accept (§8.1).
 *
 * Compiled on the spot, from the property alone: the default is the seed the
 * New-instance dialog and the form view put in a body, and one outside the
 * field's own rules is a body the very next save refuses for a value nobody
 * typed.
 *
 * Refused outright on the three kinds whose value is a pointer rather than
 * content — a reference, an asset, a link — on a plural, whose forms are the
 * row's locale's and so cannot be written once for every locale, and on a
 * block list, whose default would be a list of bodies with no component
 * named. Those are the shapes §3.5 offers no default control for, and a
 * `$ref` anywhere below is the same case seen from the other side: the
 * property's schema is not compilable on its own.
 *
 * A template's default is held to the template's rule as well as the
 * schema's: a seed holding other placeholders than the declared ones is text
 * the next save refuses, with the sentence that save would give.
 */
function checkDefault(object: Record<string, unknown>, path: string[], fields: FieldErrors): void {
  if (!('default' in object)) return
  // The root's own `default` is not a field's default and is refused by nothing
  // here: a schema that declares one describes a whole body, which the builder
  // never writes and the seeds never read.
  if (path.length === 0) return

  const keyword = object['x-quillet']
  const widget = isPropertyMap(keyword) ? keyword.widget : undefined
  const isPointer =
    (isPropertyMap(keyword) && typeof keyword.ref === 'string') ||
    (typeof widget === 'string' && OBJECT_WIDGETS.includes(widget as Widget))
  const carriesRef =
    bareRefsIn(object).length > 0 ||
    anyNodeBelow(object, (node) => typeof node.$ref === 'string' && isLocalRef(node.$ref))
  if (isPointer || carriesRef) {
    at(fields, [...path, 'default'], NO_DEFAULT_HERE)
    return
  }

  // An `$id` anywhere inside the property is not compiled at all. `removeSchema`
  // reads the *top* level only, so a nested one would be registered in the
  // shared instance's `refs` and never taken back out — unbounded growth driven
  // by requests that are being refused anyway, since `SCHEMA_ID` has already
  // reported it on this same pass. Nothing is lost: the only thing the compile
  // could add is a second sentence about one mistake.
  if (anyNodeBelow(object, (node) => node.$id !== undefined)) return

  const ajv = metaValidator()
  // A fresh copy without the default itself: a schema validating its own
  // default is the question being asked, not part of the rule.
  const { default: value, ...rule } = object
  try {
    if (!ajv.validate(rule, value)) at(fields, [...path, 'default'], BAD_DEFAULT)
    else if (widget === 'template' && typeof value === 'string') {
      const problem = placeholderProblem(value, declaredPlaceholders(keyword))
      if (problem !== null) at(fields, [...path, 'default'], problem)
    }
  } catch {
    // A property the engine will not build is already reported by the compile
    // step on the schema itself; this is not the place to say it twice.
  } finally {
    // `metaValidator()` is one instance for the whole process, and `validate`
    // on an object both caches the compiled schema under that object and
    // registers it under any `$id` it carries. Neither may be left behind: the
    // cache would grow by one entry per property any author ever gave a default
    // (the copy is a new object every call, so nothing is ever a hit), and the
    // registration would make the *second* save of the same `$id` throw "schema
    // with key or id already exists" into the catch above — losing the verdict,
    // for every project on the pod, in an order nobody can reproduce.
    // `removeSchema` on the object undoes both.
    ajv.removeSchema(rule)
  }
}

/**
 * The placeholders an `x-quillet` declares, as the walk reads them: the
 * strings of its list, or none. A list the keyword's own check refuses is
 * reported there, so this only has to not throw on one.
 */
function declaredPlaceholders(keyword: unknown): string[] {
  const list = isPropertyMap(keyword) ? keyword.placeholders : undefined
  return Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : []
}

/**
 * Whether this node or any below it matches.
 *
 * Two questions of the same shape — does a `#/…` pointer hang off this
 * property, and does an `$id` — and both are asked of a property about to be
 * compiled on its own.
 */
function anyNodeBelow(
  object: Record<string, unknown>,
  matches: (node: Record<string, unknown>) => boolean,
): boolean {
  let found = false
  forEachSchemaNode(object, (node) => {
    if (matches(node)) found = true
  })
  return found
}

/** The extension keyword's shape, and the rules that span two keywords. */
function checkXQuillet(
  value: unknown,
  object: Record<string, unknown>,
  path: string[],
  fields: FieldErrors,
  isRoot: boolean,
): void {
  const parsed = xQuilletSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    at(fields, [...path, ...issue.path.map(String)], issue.message)
    return
  }
  const keyword = parsed.data
  const type = object.type

  // First, because it is the one contradiction the others cannot describe: a
  // property asking for both says two things about one control, and every
  // sentence below would be answering only half of it.
  if (keyword.ref !== undefined && keyword.widget !== undefined) {
    at(fields, path, refOrWidget(keyword.widget))
    return
  }
  if (keyword.ref !== undefined && type !== 'object') at(fields, path, REF_NEEDS_OBJECT)
  if (keyword.widget !== undefined) {
    if (OBJECT_WIDGETS.includes(keyword.widget) && type !== 'object') {
      at(fields, path, WIDGET_NEEDS_OBJECT)
    }
    if (keyword.widget === 'code' && keyword.language === undefined) {
      at(fields, [...path, 'widget'], CODE_NEEDS_LANGUAGE)
    }
    if (keyword.widget === 'template' && type !== 'string') {
      at(fields, path, TEMPLATE_NEEDS_STRING)
    }
    const shape =
      keyword.widget === 'plural'
        ? PLURAL_SHAPE_KEYWORDS.find((name) => object[name] !== undefined)
        : undefined
    if (shape !== undefined) at(fields, path, pluralDefinesItsShape(shape))
    if (keyword.widget === 'plural' && keyword.translatable === false && !isRoot) {
      at(fields, [...path, 'translatable'], PLURAL_IS_TRANSLATED)
    }
  }
  if (keyword.language !== undefined && keyword.widget !== 'code') {
    at(fields, [...path, 'language'], LANGUAGE_NEEDS_CODE)
  }
  if (keyword.placeholders !== undefined) {
    if (keyword.widget !== 'template' && keyword.widget !== 'plural') {
      at(fields, [...path, 'placeholders'], PLACEHOLDERS_NEED_WIDGET)
    } else {
      checkPlaceholdersOnce(keyword.placeholders, [...path, 'placeholders'], fields)
    }
  }
  // The root included, and a group: neither is a field that holds a file.
  const holdsAFile = keyword.widget !== undefined && isFileWidget(keyword.widget)
  if (keyword.accept !== undefined && !holdsAFile) {
    at(fields, [...path, 'accept'], fileSettingNeedsWidget('accept'))
  }
  if (keyword.maxBytes !== undefined && !holdsAFile) {
    at(fields, [...path, 'maxBytes'], fileSettingNeedsWidget('maxBytes'))
  }

  // Placement, in both directions. Three of these are settings of the
  // component and two are settings of a field: a `preview` on a group would
  // name a field the listing cannot read, a `singleton` below the root would
  // be a rule about a property, and a `translatable` on the root is a whole
  // component marked where §5 reads nothing.
  if (keyword.translatable !== undefined && isRoot) {
    at(fields, path, TRANSLATABLE_IS_FIELD)
  }
  if (keyword.widget === 'plural' && isRoot) {
    at(fields, path, PLURAL_IS_FIELD)
  }
  if (keyword.singleton !== undefined && !isRoot) {
    at(fields, [...path, 'singleton'], SINGLETON_IS_ROOT)
  }
  if (keyword.preview !== undefined) {
    if (!isRoot) at(fields, [...path, 'preview'], PREVIEW_IS_ROOT)
    else checkPreview(keyword.preview, object.properties, [...path, 'preview'], fields)
  }
  if (keyword.page !== undefined && !isRoot) {
    at(fields, [...path, 'page'], PAGE_IS_ROOT)
  }
  if (keyword.role !== undefined) {
    if (isRoot) at(fields, [...path, 'role'], ROLE_IS_FIELD)
    else checkRole(keyword.role, object, keyword, [...path, 'role'], fields)
  }
  if (keyword.order !== undefined) checkOrder(keyword.order, object.properties, path, fields)
}

/**
 * No plural below a group that shares its fields (`PLURAL_INSIDE_SHARED`).
 *
 * Follows `properties` only, as the locale merge does: a group's flag reaches
 * every field below it (`schema-paths`'s descent inherits it), and an array —
 * `items` or `prefixItems` — is where it stops mattering, because an array
 * merges whole. A plural's own flag is `checkXQuillet`'s to report.
 */
function checkPluralsOutsideSharedGroups(
  node: Record<string, unknown>,
  path: string[],
  shared: boolean,
  fields: FieldErrors,
): void {
  if (!isPropertyMap(node.properties)) return
  for (const [name, value] of Object.entries(node.properties)) {
    if (!isPropertyMap(value)) continue
    const here = [...path, 'properties', name]
    const keyword = isPropertyMap(value['x-quillet']) ? value['x-quillet'] : {}
    if (shared && keyword.widget === 'plural') {
      at(fields, [...here, 'x-quillet', 'widget'], PLURAL_INSIDE_SHARED)
    }
    checkPluralsOutsideSharedGroups(value, here, shared || keyword.translatable === false, fields)
  }
}

/**
 * Each placeholder is declared once.
 *
 * Reported under the entry that repeats it, as `order` is: the list is one the
 * author edits entry by entry, and the second copy is the one to remove.
 */
function checkPlaceholdersOnce(names: string[], path: string[], fields: FieldErrors): void {
  const seen = new Set<string>()
  for (const [index, name] of names.entries()) {
    if (seen.has(name)) {
      at(fields, [...path, String(index)], listedTwice(name))
      return
    }
    seen.add(name)
  }
}

/** The preview names a root property, and that property holds text. */
function checkPreview(
  name: string,
  properties: unknown,
  path: string[],
  fields: FieldErrors,
): void {
  if (!isPropertyMap(properties) || !(name in properties)) {
    at(fields, path, notAField(name))
    return
  }
  const property = properties[name]
  const type = isPropertyMap(property) ? property.type : undefined
  if (type !== 'string') at(fields, path, PREVIEW_MUST_BE_TEXT)
}

/**
 * A role fits the field it is written on (design §3.3).
 *
 * The check is about the *field's* kind rather than the role's spelling, so it
 * reads the same three things the rest of this file does: the JSON Schema
 * `type`, the widget, and — for `action` — the `format`. A role the renderer
 * cannot honour is refused while the author still has the schema open, which is
 * the same bargain `widget` and `preview` already strike.
 *
 * `meta` and `hidden` fit anything: one is "draw this small" and the other is
 * "do not draw this", and neither is a claim about what the field holds.
 */
function checkRole(
  role: Role,
  object: Record<string, unknown>,
  keyword: { widget?: Widget; ref?: string },
  path: string[],
  fields: FieldErrors,
): void {
  const type = object.type
  const widget = keyword.widget
  switch (role) {
    // Richtext and markdown are widgets on a string, so `type` alone answers
    // for all three of them.
    case 'heading':
    case 'eyebrow':
    case 'body':
      if (type !== 'string') at(fields, path, roleNeedsText(role))
      return
    case 'media':
      if (widget === undefined || !isFileWidget(widget)) {
        at(fields, path, ROLE_MEDIA_NEEDS_FILE)
      }
      return
    case 'action':
      if (widget !== 'link' && !(type === 'string' && object.format === 'uri')) {
        at(fields, path, ROLE_ACTION_NEEDS_LINK)
      }
      return
    // A group is an inline object with properties of its own: not a reference,
    // not an asset, not a link. All three of those are objects too, which is
    // why the widget and the ref are ruled out rather than assumed absent.
    case 'seo':
      if (type !== 'object' || widget !== undefined || keyword.ref !== undefined) {
        at(fields, path, ROLE_SEO_NEEDS_GROUP)
      }
      return
    case 'meta':
    case 'hidden':
      return
  }
}

/**
 * Every entry names a property of this object, each exactly once, all of them.
 *
 * All three, because the order is content (§2.2) and the form view sorts by it:
 * an entry naming nothing draws no field, a duplicate draws one twice, and a
 * property left out draws nowhere at all.
 *
 * The completeness sweep runs only once every entry is sound, and it is the
 * entries that are reported first: a list holding a name that is not a field,
 * or one name twice, is a list whose length says nothing yet — telling the
 * author it is also missing `blurb` is a second message about the one mistake
 * they are already looking at.
 */
function checkOrder(
  order: string[],
  properties: unknown,
  path: string[],
  fields: FieldErrors,
): void {
  if (!isPropertyMap(properties)) {
    at(fields, [...path, 'order'], ORDER_NEEDS_PROPERTIES)
    return
  }
  const seen = new Set<string>()
  let sound = true
  for (const [index, name] of order.entries()) {
    const entry = [...path, 'order', String(index)]
    if (!(name in properties)) {
      at(fields, entry, notAFieldOfObject(name))
      sound = false
      continue
    }
    if (seen.has(name)) {
      at(fields, entry, listedTwice(name))
      sound = false
    }
    seen.add(name)
  }
  if (!sound) return

  for (const name of Object.keys(properties)) {
    // `_component` is refused as an author's property, so it is never in
    // `properties` at this point and never has to be listed.
    if (!seen.has(name)) {
      at(fields, [...path, 'order'], missingFromOrder(name))
      return
    }
  }
}
