import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

/**
 * A component's name on screen: its title where it has one, else its name
 * (§8.3).
 *
 * One place, because the library, the pickers and every dialog have to agree
 * about what a component is called — a row headed "Hero" whose Delete
 * confirmation names `hero` is two things as far as the reader is concerned.
 *
 * In `lib/` rather than beside the table it was first needed for, so that a
 * picker importing it does not import a table: these are rules about names, and
 * nothing here renders anything.
 */
export function componentLabel(item: Pick<SchemaSummary, 'name' | 'title'>): string {
  return item.title ?? item.name
}

/**
 * An instance's label, everywhere the dashboard draws one (§8.3).
 *
 * The preview field is what a person called the thing, the title is what they
 * called the document, and the key is what the system calls it — in that order,
 * because that is the order of how much the reader chose.
 *
 * A caller that has no title for the row passes `null` and gets the other two:
 * `POST …/schemas/<name>/validate` answers `preview` and no title, so the
 * Instances sheet is exactly that caller.
 */
export function instanceLabel(row: {
  preview: string | null
  title: string | null
  key: string
}): string {
  return row.preview ?? row.title ?? row.key
}
