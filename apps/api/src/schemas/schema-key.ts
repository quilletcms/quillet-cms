import { SLUG_PATTERN } from '../common/slug'
import { SCHEMAS_SEGMENT, isValidKey } from '../documents/key.util'

/** The reserved folder every schema document lives directly inside. */
export const SCHEMAS_PREFIX = `${SCHEMAS_SEGMENT}/`

/**
 * A schema's name: the slug grammar, because a name becomes a key segment, a
 * TypeScript type name (`typeNameOf`) and a file name in the generated types,
 * and none of the three survives a leading `_` or a dot.
 *
 * The same source as the `name` path parameter is documented from, rather than
 * a copy that agrees with it today: `SLUG_PATTERN` is the rule, and both the
 * enforcement here and the OpenAPI `pattern` are derived from it.
 *
 * Exported only so a request schema can publish the shape it accepts — an
 * OpenAPI `pattern` a client can check against before it sends. What the API
 * itself asks is `isValidSchemaName`: the pattern alone would take a name no
 * key could ever be long enough to hold.
 */
export const SCHEMA_NAME_PATTERN = SLUG_PATTERN

/** Whether `key` lives under the reserved folder, valid name or not. */
export function isSchemaKey(key: string): boolean {
  return key.startsWith(SCHEMAS_PREFIX)
}

/**
 * The schema's name for `_schemas/<name>`; `null` for anything else under the
 * folder — a nested key, a bad name, or the folder's own `_index`, which is
 * settings rather than a schema.
 */
export function schemaNameOf(key: string): string | null {
  if (!isSchemaKey(key)) return null
  const name = key.slice(SCHEMAS_PREFIX.length)
  return SCHEMA_NAME_PATTERN.test(name) ? name : null
}

/** `faq-item` → `FaqItem`; a leading digit gets an `N` so the identifier is legal. */
export function typeNameOf(name: string): string {
  const pascal = name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return /^[0-9]/.test(pascal) ? `N${pascal}` : pascal
}

/**
 * What two names that generate the same type name have in common.
 *
 * Case-insensitive: `faq-item` and `faqitem` become `FaqItem` and `Faqitem`,
 * which are two distinct TypeScript identifiers and one indistinguishable pair
 * to a reader — and one file name on a case-insensitive filesystem, which is
 * where the generated types land.
 */
export function typeNameKeyOf(name: string): string {
  return typeNameOf(name).toLowerCase()
}

/**
 * The names the type generator needs for itself.
 *
 * The generated module declares a `Ref<T>` for a document reference, a `Link`
 * for a `widget: link` property, a `Plural` for a `widget: plural` property, an
 * `Asset` and the `ResolvedAsset` behind it for a media property (§8.7), a
 * `Schemas` map of every type in the environment and a `Lakes` map of every
 * data lake's fields; a schema called `ref`, `link`, `plural`, `asset`,
 * `resolved-asset`, `schemas` or `lakes` would generate
 * an identifier with the same name and shadow one of them, which is a build
 * error in the consumer's project rather than anything this API would notice.
 * Cheaper to refuse the name while the author is still looking at the form.
 * (Refused only when the save would create the schema: an environment that
 * saved a `lakes` or a `plural` component before the name was reserved keeps
 * it editable, and the map or the plural type gives way to it as `Lakes2` or
 * `Plural2` — `assertNameNotReserved`.)
 *
 * Reserved whether or not an environment has made the generator emit the
 * declaration: the file is regenerated on every pull, so a name that is legal
 * today would break the build on the day somebody adds an image field.
 */
export const RESERVED_SCHEMA_NAMES: readonly string[] = [
  'asset',
  'lakes',
  'link',
  'plural',
  'ref',
  'resolved-asset',
  'schemas',
]

/** What a schema named after one of the generator's own identifiers is told. */
export const reservedSchemaName = (name: string): string =>
  `"${name}" is reserved for the generated types.`

/** What a key under `_schemas/` that names no schema is told. */
export const BAD_SCHEMA_KEY = 'A schema lives directly under _schemas/, one segment deep.'

/** What a schema saved as anything but json is told. */
export const SCHEMA_IS_JSON = 'A schema is a json document.'

/** What a schema saved in a translation is told. */
export const SCHEMA_DEFAULT_LOCALE_ONLY = 'A schema exists only in the default locale.'

/** What a `schema` that is not a schema name is told, wherever it is rejected. */
export const BAD_SCHEMA_NAME =
  'Use lowercase letters, numbers and hyphens, starting with a letter or number.'

/** What a document that is not json is told when it names a schema. */
export const SCHEMA_NEEDS_JSON = 'Only json documents can have a schema.'

/** What a schema document is told when it names a schema of its own. */
export const SCHEMA_HAS_NO_SCHEMA = 'A schema document has no schema.'

/** What a document naming a schema this environment does not hold is told. */
export const noSuchSchema = (name: string): string => `This project has no schema named "${name}".`

/**
 * What a save that would take a document's last binding away is told.
 *
 * The invariant (§8.5): no operation may leave a document whose stored body was
 * written under a binding without that binding. A write always carries a body,
 * so `schema: null` on a document nothing else binds is one call from
 * bound-and-sanitised to raw-on-delivery — the body it carries is stored
 * exactly as it was sent, published and served that way.
 *
 * Deleting is the way out, and the sentence says so: it is a thing the caller
 * can actually do, and it takes the stored body with it rather than leaving one
 * behind that nothing measures any more.
 */
export const unbindsDocument = (name: string): string =>
  `This document is bound to \`${name}\`; delete it to write a body without one.`

/**
 * What a schema that ajv will not build is told, on the schema itself.
 *
 * ajv's own words, and the one place they are shown: §7 says an untrusted
 * schema that will not compile is a 422 on the schema rather than a 500 on
 * whoever referenced it, and the reader here is the schema's author — the
 * message names the keyword and the path, which is precisely what they need and
 * exactly what a content editor must never be shown.
 */
export const schemaWillNotCompile = (reason: string): string =>
  `This schema does not compile: ${reason}.`

/**
 * What a schema the type generator will not take is told, on the schema itself.
 *
 * Separate from `schemaWillNotCompile` because it is a different tool refusing
 * for different reasons — ajv builds a validator and `json-schema-to-typescript`
 * writes a declaration, and a schema can be perfectly valid and still have no
 * type worth writing. Both name the tool's own words, and both are read by the
 * schema's author.
 */
export const cannotGenerateType = (reason: string): string =>
  `This schema cannot be turned into a type: ${reason}.`

/** What a document bound to a schema nobody can build is told instead. */
export const brokenSchema = (name: string): string =>
  `The schema "${name}" does not compile; fix it first.`

/** What a publish naming a schema that is not live yet is told. */
export const publishSchemaFirst = (name: string): string => `Publish the schema "${name}" first.`

/**
 * Whether `name` is a schema name the key grammar would also accept.
 *
 * The single answer three surfaces have to agree on: the key a schema is saved
 * at, a document's `schema`, and a folder's `defaultSchema`. The length check
 * rides along with `isValidKey`, so a name too long to address `_schemas/<name>`
 * is refused where it is written rather than where it would be looked up.
 */
export const isValidSchemaName = (name: string): boolean =>
  SCHEMA_NAME_PATTERN.test(name) && isValidKey(SCHEMAS_PREFIX + name)
