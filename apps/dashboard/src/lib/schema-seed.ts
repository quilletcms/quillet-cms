import { isObject } from './json-schema-problems'
import { pluralCategories } from './plural-categories'

/**
 * The smallest body a schema accepts: every required property, holding the
 * emptiest value of its type, and nothing else.
 *
 * For the New document dialog, which creates a document to get somebody into
 * the editor and has no fields for the body. Its `{}` was refused by any folder
 * bound to a schema with a required property — the API measures a write against
 * the schema in force — so the person had to create the page *before* binding
 * its folder, which is a workaround nobody should have to know. Seeded, the
 * document is created and the editor's form opens on the fields to fill.
 *
 * Emptiest rather than plausible: `""` for a string, `false` for a flag, `[]`
 * for a list, `minimum` or 0 for a number, the first `enum` value where the
 * schema only allows a few. A reference slot (`x-quillet.ref`) is left out even
 * when required: it is a choice the editor offers as a picker, and a seeded
 * `{}` there would be refused for a different reason. A property this cannot
 * give a value to — no type, a `$ref` outside the closure — is left out too,
 * and the API's refusal names it in the dialog.
 *
 * The two widgets the API holds to their placeholders are seeded with them,
 * because their emptiest values are refused: a required template holds each of
 * its placeholders written `{{ name }}`, separated by a space, and a required
 * plural holds `locale`'s forms, each holding that same text. A plural that
 * declares no placeholders has no text an honest seed could give it, and is
 * left out as a reference slot is — and so is any plural when `locale` is not
 * given, since its forms are the locale's.
 *
 * `refs` is the closure the bound schema was fetched with (`useDocumentSchema`),
 * so a required property that is itself a named schema gets that schema's own
 * required properties, recursively and without following a cycle twice.
 * `locale` is the one the body is written in, which the API measures a plural
 * against: the locale chosen in the New document dialog, the edited document's
 * own for a block inserted into it, the project's default for a new instance.
 */
export function seedFor(
  schema: unknown,
  refs: Record<string, unknown> = {},
  locale?: string,
): object {
  const seeded = seed(schema, refs, locale, new Set())
  return isObject(seeded) ? seeded : {}
}

/** The value for one schema, or `undefined` for one nothing honest fits. */
function seed(
  schema: unknown,
  refs: Record<string, unknown>,
  locale: string | undefined,
  seen: Set<unknown>,
): unknown {
  if (!isObject(schema)) return undefined
  if (seen.has(schema)) return undefined

  const x = isObject(schema['x-quillet']) ? schema['x-quillet'] : {}
  if (x.ref !== undefined) return undefined

  const ref = schema.$ref
  if (typeof ref === 'string') {
    const target = refs[ref]
    if (target === undefined) return undefined
    seen.add(schema)
    try {
      return seed(target, refs, locale, seen)
    } finally {
      seen.delete(schema)
    }
  }

  // The field's own default before the emptiest value of its type (§3.6): a
  // component that says what a field starts with is a component whose new
  // instances should start there.
  if ('default' in schema) return structuredClone(schema.default)
  if ('const' in schema) return schema.const
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0]

  if (x.widget === 'template' || x.widget === 'plural') {
    const text = placeholdersText(x.placeholders)
    if (x.widget === 'template') return text
    if (text === '' || locale === undefined) return undefined
    return Object.fromEntries(pluralCategories(locale).map((form) => [form, text]))
  }

  switch (typeOf(schema)) {
    case 'string':
      return ''
    case 'number':
    case 'integer':
      return typeof schema.minimum === 'number' ? schema.minimum : 0
    case 'boolean':
      return false
    case 'array':
      return []
    case 'null':
      return null
    case 'object': {
      seen.add(schema)
      try {
        const properties = isObject(schema.properties) ? schema.properties : {}
        const body: Record<string, unknown> = {}
        for (const name of Array.isArray(schema.required) ? schema.required : []) {
          if (typeof name !== 'string') continue
          const value = seed(properties[name], refs, locale, seen)
          if (value !== undefined) body[name] = value
        }
        // Every optional property that declares a default, too (§3.6). A
        // default is what the component says the field starts with, and a seed
        // that only honoured it for required fields would leave a new instance
        // half-defaulted — the two halves of one decision made differently.
        for (const [name, property] of Object.entries(properties)) {
          if (name in body || !isObject(property) || !('default' in property)) continue
          body[name] = structuredClone(property.default)
        }
        return body
      } finally {
        seen.delete(schema)
      }
    }
    default:
      return undefined
  }
}

/** `["name", "count"]` → `{{ name }} {{ count }}`; `''` for none. */
function placeholdersText(placeholders: unknown): string {
  if (!Array.isArray(placeholders)) return ''
  return placeholders
    .filter((name): name is string => typeof name === 'string')
    .map((name) => `{{ ${name} }}`)
    .join(' ')
}

/**
 * The type a schema is about, read as JSON Schema allows it to be written:
 * `type: "string"`, `type: ["string", "null"]` (the first), or no `type` at all
 * on a schema that is plainly an object because it has `properties`.
 */
function typeOf(schema: Record<string, unknown>): string | null {
  const type = schema.type
  if (typeof type === 'string') return type
  if (Array.isArray(type) && typeof type[0] === 'string') return type[0]
  if (isObject(schema.properties) || Array.isArray(schema.required)) return 'object'
  return null
}
