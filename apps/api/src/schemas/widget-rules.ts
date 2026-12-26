import type { FieldErrors } from '../common/errors/field-error'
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
