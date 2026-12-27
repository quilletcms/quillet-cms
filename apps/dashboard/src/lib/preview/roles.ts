import type { FieldSpec, Role } from '../schema-form/field-spec'

/** One field of an object, and the role the preview draws it as. */
export type RoleAssignment = {
  field: FieldSpec
  /**
   * `null` for a field that has no role of its own: a group, a block list, an
   * embedded component or a reference. Those are structure — the preview goes
   * *into* them rather than drawing them as something — so a role would be an
   * answer to a question nobody asked.
   */
  role: Role | null
}

/**
 * Whether a string is prose rather than a choice, a date or an address.
 *
 * The word "plain" carries the heading rule, so it is defined once here: no
 * `enum` and no `format`. A widget is not part of it because the cascade in
 * `infer` settles `markdown` and `textarea` a step earlier.
 */
function isPlain(field: Extract<FieldSpec, { kind: 'string' }>): boolean {
  return field.enum === undefined && field.format === undefined
}

/**
 * What a field is drawn as when it says nothing (design §5.2).
 *
 * A cascade rather than a lookup, because two of the rules are about position
 * and one is about the field beside it: the first plain string of an object is
 * its heading and every later one is body. `headingUsed` is that memory, and it
 * is the only state in the whole module.
 *
 * Exhaustive over `FieldSpec['kind']` on purpose — no `default` branch. A kind
 * added to the union later fails to compile here until somebody decides how it
 * is drawn, which is the entire reason the union is closed.
 */
function infer(field: FieldSpec, headingUsed: boolean): Role | null {
  switch (field.kind) {
    case 'asset':
      return 'media'
    case 'link':
      return 'action'
    // A count's sentence ("3 items in your cart") is prose, never a heading:
    // which of its forms is drawn depends on a number the page fills in.
    case 'richtext':
    case 'plural':
      return 'body'
    // A sentence with holes in it is still plain text, and takes the heading
    // rule a plain string does: "Welcome back, {{ name }}" leads a page.
    case 'template':
      return headingUsed ? 'body' : 'heading'
    case 'code':
    case 'number':
    case 'boolean':
    case 'array':
      return 'meta'
    case 'ref':
    case 'group':
    case 'component':
    case 'blocks':
      return null
    case 'string': {
      // Before the plain test: a `uri` is an address wherever it sits, and a
      // textarea is prose even where it is the first field of the object.
      if (field.format === 'uri') return 'action'
      if (field.widget === 'markdown' || field.widget === 'textarea') return 'body'
      if (!isPlain(field)) return 'meta'
      const short = field.maxLength === undefined || field.maxLength <= 120
      return !headingUsed && short ? 'heading' : 'body'
    }
  }
}

/**
 * Each field of one object, paired with the role it is drawn as.
 *
 * Over a list rather than over a field, because the heading rule is positional:
 * "the first plain string" is not a fact about a field, it is a fact about a
 * field's place among its siblings. A per-field function would have to be given
 * that context anyway, and would invite being called without it.
 *
 * A written role always wins, and never consumes the heading: inference does
 * not look ahead at what an author put further down, so a component whose
 * third field is an explicit `heading` still infers one for its first. Two
 * headings is legal (design §3.3), and a rule that quietly changed the first
 * field's role because of the third would be one nobody could predict.
 */
export function rolesIn(fields: FieldSpec[]): RoleAssignment[] {
  let headingUsed = false
  return fields.map((field) => {
    if (field.role !== undefined) return { field, role: field.role }
    const role = infer(field, headingUsed)
    if (role === 'heading') headingUsed = true
    return { field, role }
  })
}
