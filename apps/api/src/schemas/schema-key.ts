import { SCHEMAS_SEGMENT, isValidKey } from '../documents/key.util'

/** The reserved folder every schema document lives directly inside. */
export const SCHEMAS_PREFIX = `${SCHEMAS_SEGMENT}/`

/**
 * A schema's name. The key-segment grammar minus the dots and underscores: a
 * name also becomes a TypeScript type name (`typeNameOf`) and a file name in
 * the generated types, and neither survives a leading `_` or a dot.
 */
const NAME = /^[a-z0-9][a-z0-9-]*$/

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
  return NAME.test(name) ? name : null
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
 * The generated module declares a `Ref<T>` for a document reference and a
 * `Schemas` map of every type in the environment; a schema called `ref` or
 * `schemas` would generate an identifier with the same name and shadow one of
 * them, which is a build error in the consumer's project rather than anything
 * this API would notice. Cheaper to refuse the name while the author is still
 * looking at the form.
 */
export const RESERVED_SCHEMA_NAMES: readonly string[] = ['ref', 'schemas']

/** What a schema named after one of the generator's own identifiers is told. */
export const reservedSchemaName = (name: string): string =>
  `"${name}" is reserved for the generated types.`

/** What a key under `_schemas/` that names no schema is told. */
export const BAD_SCHEMA_KEY = 'A schema lives directly under _schemas/, one segment deep.'

/** What a schema saved as anything but json is told. */
export const SCHEMA_IS_JSON = 'A schema is a json document.'

/** What a schema saved in a translation is told. */
export const SCHEMA_DEFAULT_LOCALE_ONLY = 'A schema exists only in the default locale.'

/** Whether `name` is a schema name the key grammar would also accept. */
export const isValidSchemaName = (name: string): boolean =>
  NAME.test(name) && isValidKey(SCHEMAS_PREFIX + name)
