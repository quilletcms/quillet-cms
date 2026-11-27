import { z } from 'zod'

/**
 * The Title box, in to out: the rule the editor's Details form holds a title
 * to, and the data lake's Edit title dialog too — both save the field through
 * the same `PUT`, and a second copy of the rule would let them disagree.
 *
 * Beside `metadata-form.tsx` rather than in it, as `locale-fields.ts` is beside
 * its picker: a module exporting a component and a value is one fast refresh
 * reloads whole.
 */
export const titleField = z
  .string()
  .max(200, 'Keep the title under 200 characters.')
  // An empty box means the document has no title of its own, which the API
  // spells `null`. `''` would be a title made of nothing.
  .transform((title) => (title.trim() === '' ? null : title))
