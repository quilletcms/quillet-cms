import type { FieldErrors } from '../common/errors/field-error'
import { placeholderProblem } from './placeholders'
import { referenceField } from './references'
import { valuesAt, type SchemaPath } from './schema-paths'
import { MAX_STRING_LENGTH } from './validate'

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
 */
export function validateTemplates(merged: unknown, paths: readonly SchemaPath[]): FieldErrors {
  const fields: FieldErrors = {}
  for (const entry of paths) {
    if (entry.widget !== 'template') continue
    const declared = entry.placeholders ?? []
    const pattern = { path: entry.path, ...(entry.branches ? { branches: entry.branches } : {}) }
    for (const { path, value } of valuesAt(merged, [pattern])) {
      if (typeof value !== 'string' || value.length > MAX_STRING_LENGTH) continue
      const problem = placeholderProblem(value, declared)
      if (problem !== null) fields[referenceField(path)] ??= problem
    }
  }
  return fields
}
