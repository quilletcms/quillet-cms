import { COMPONENT_KEY } from './schema-form/field-spec'
import { seedFor } from './schema-seed'

/**
 * A component, inline in a body (spec §2.2).
 *
 * The marker first, so a reader meets the name before the fields it belongs
 * to — and written on every block rather than only where a multi-component
 * block list requires it, which is what the form view's "Add block" does. A
 * block that says what it is can be moved into a slot later without an edit.
 *
 * A body that has not arrived yields the marker alone rather than nothing: the
 * component is what the person chose, and the fields are what the seed would
 * have added.
 *
 * `locale` is the edited document's: a required plural in the block is seeded
 * with that locale's forms, which is what the API measures it against.
 */
export function blockFor(
  name: string,
  body: unknown,
  schemas: Record<string, unknown>,
  locale?: string,
): Record<string, unknown> {
  return {
    [COMPONENT_KEY]: name,
    ...(body === undefined ? {} : seedFor(body, schemas, locale)),
  }
}

/**
 * The same block as text, indented to sit where the cursor is.
 *
 * A reference is one line and can ignore the column it lands in. A block
 * cannot: pretty-printed and inserted verbatim it lands ragged against the
 * JSON around it. Every line after the first is pushed out by the cursor's
 * column; the first is not, because the editor is already there.
 */
export function blockText(
  name: string,
  body: unknown,
  schemas: Record<string, unknown>,
  column: number,
  locale?: string,
): string {
  const json = JSON.stringify(blockFor(name, body, schemas, locale), null, 2)
  if (column === 0) return json
  const pad = ' '.repeat(column)
  return json.split('\n').join(`\n${pad}`)
}
