import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** The two things a document row's menu offers, named as the menu names them. */
export type RowAction = 'Rename (F2)' | 'Delete (Del)'

/** Opens the menu on the row called `name` — the button anybody can see. */
export async function openRowMenu(name: string): Promise<HTMLElement> {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }))
  return screen.findByRole('menu')
}

/** Picks `action` from the row's menu, the way a pointer would. */
export async function chooseRowAction(name: string, action: RowAction): Promise<void> {
  await openRowMenu(name)
  await userEvent.click(await screen.findByRole('menuitem', { name: action }))
}
