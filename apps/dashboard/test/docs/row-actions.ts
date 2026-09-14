import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** The two things a document row's menu offers, named as the menu names them. */
export type RowAction = 'Rename (F2)' | 'Delete (Del)'

/**
 * Which section a row is looked for in.
 *
 * Needed since the sidebar split: two documents can share a leaf name across
 * kinds — `_schemas/settings` is the component `settings` and
 * `_singletons/settings` is its one instance — so an unscoped "Actions for
 * settings" finds both.
 */
export type Section = 'Documents' | 'Component instances' | 'Schemas'

/** Opens the menu on the row called `name` — the button anybody can see. */
export async function openRowMenu(
  name: string,
  section: Section = 'Documents',
): Promise<HTMLElement> {
  const tree = await screen.findByRole('tree', { name: section })
  await userEvent.click(await within(tree).findByRole('button', { name: `Actions for ${name}` }))
  return screen.findByRole('menu')
}

/** Picks `action` from the row's menu, the way a pointer would. */
export async function chooseRowAction(
  name: string,
  action: RowAction,
  section: Section = 'Documents',
): Promise<void> {
  await openRowMenu(name, section)
  await userEvent.click(await screen.findByRole('menuitem', { name: action }))
}
