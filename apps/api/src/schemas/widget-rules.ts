import type { FieldErrors } from '../common/errors/field-error'
import { isPlainObject } from '../documents/merge'
import { pluralCategories } from '../locales/plural-categories'
import { holdsExactly, placeholderSentence } from './placeholders'
import { referenceField } from './references'
import { eachValueAt, type SchemaPath } from './schema-paths'
import { MAX_FIELDS, MAX_STRING_LENGTH } from './validate'

/**
 * Every template field in a body whose text holds other placeholders than the
 * ones its schema declares, keyed by the field's body path.
 *
 * A rule ajv cannot state: "these names, each at least once, and no others" is
 * a fact about the text's placeholders as a set, so the widget is the
 * declaration and this is the rule it stands for — as `validateLinks` is for a
 * link. Measured on the body a reader is served (a translation merged over the
 * default locale), because that is the text a client will fill in.
 *
 * A value that is not text is left alone: the schema says it must be a
 * string, and ajv has already said so in its own words. So is text past the
 * string budget, which `validateBody` has already refused without reading it.
 *
 * A block that does not name its component is skipped, as every other refusal
 * reading a block list does: the rule belongs to one branch, and which branch
 * the block is under is what the body has not said.
 *
 * The answer names at most `MAX_FIELDS` fields, as a schema refusal does, and
 * the walk stops once it has them. `fields` is the answer being assembled:
 * another widget rule given the same map fills what this one left, so the cap
 * holds across the widget rules together. ajv's own answer is capped apart.
 */
export function validateTemplates(
  merged: unknown,
  paths: readonly SchemaPath[],
  fields: FieldErrors = {},
): FieldErrors {
  let named = Object.keys(fields).length
  for (const entry of paths) {
    if (named >= MAX_FIELDS) break
    if (entry.widget !== 'template') continue
    const declared = entry.placeholders ?? []
    const wanted = new Set(declared)
    // One sentence per schema path: it depends on the declaration alone.
    const sentence = placeholderSentence(declared)
    const pattern = { path: entry.path, ...(entry.branches ? { branches: entry.branches } : {}) }
    for (const { path, value } of eachValueAt(merged, [pattern])) {
      if (typeof value !== 'string' || value.length > MAX_STRING_LENGTH) continue
      if (holdsExactly(value, wanted)) continue
      const field = referenceField(path)
      if (field in fields) continue
      fields[field] = sentence
      if (++named >= MAX_FIELDS) break
    }
  }
  return fields
}

/** What a plural whose forms are not its locale's is told. */
export const pluralFormsDiffer = (locale: string, forms: readonly string[]): string =>
  `Give exactly these forms for ${locale}: ${forms.join(', ')}.`

/** What a plural form that is empty, or is not text, is told. */
export const PLURAL_FORM_IS_TEXT = 'Write this form as text.'

/**
 * Every plural field in a row whose forms are not its locale's, or whose
 * forms are not text holding the declared placeholders, keyed by body path.
 *
 * Measured on the row as written and in the row's own locale, never on the
 * merge: which forms a plural has is a fact about one language's grammar
 * (`pluralCategories`), and a translation that leaves the field out inherits
 * the default locale's plural whole, which was checked on its own row. So a
 * row that does not hold the field has nothing to answer for here.
 *
 * The forms are exactly the locale's — one too many is as wrong as one too
 * few, since a client picks the form by the locale's rules and a form it never
 * picks is text nobody reads. That is said once, at the field; only a plural
 * with the right forms has each of them checked, at `<path>.<form>`, to be
 * non-empty text holding exactly the declared placeholders.
 *
 * A value that is not an object is left to the schema, which says
 * `type: "object"` in ajv's own words; a form past the string budget is left
 * to `validateBody`, which has already refused it. A block that does not name
 * its component is skipped, as `validateTemplates` skips one.
 *
 * `fields` is the answer the other widget rules are filling, so the cap of
 * `MAX_FIELDS` holds across them together: a full map is not walked further.
 */
export function validatePlurals(
  stored: unknown,
  paths: readonly SchemaPath[],
  locale: string,
  fields: FieldErrors = {},
): FieldErrors {
  let named = Object.keys(fields).length
  if (named >= MAX_FIELDS) return fields
  const name = (field: string, sentence: string): boolean => {
    if (field in fields) return false
    fields[field] = sentence
    return ++named >= MAX_FIELDS
  }
  // Read once per call: every plural in the row is in the same locale.
  let forms: readonly string[] | null = null
  for (const entry of paths) {
    if (named >= MAX_FIELDS) break
    if (entry.widget !== 'plural') continue
    const declared = entry.placeholders ?? []
    const wanted = new Set(declared)
    const sentence = placeholderSentence(declared)
    const pattern = { path: entry.path, ...(entry.branches ? { branches: entry.branches } : {}) }
    walk: for (const { path, value } of eachValueAt(stored, [pattern])) {
      if (!isPlainObject(value)) continue
      forms ??= pluralCategories(locale)
      const field = referenceField(path)
      const keys = Object.keys(value)
      if (keys.length !== forms.length || !forms.every((form) => Object.hasOwn(value, form))) {
        if (name(field, pluralFormsDiffer(locale, forms))) break
        continue
      }
      for (const form of forms) {
        const text = value[form]
        if (typeof text === 'string' && text.length > MAX_STRING_LENGTH) continue
        const problem =
          typeof text !== 'string' || text.length === 0
            ? PLURAL_FORM_IS_TEXT
            : holdsExactly(text, wanted)
              ? null
              : sentence
        if (problem !== null && name(`${field}.${form}`, problem)) break walk
      }
    }
  }
  return fields
}
