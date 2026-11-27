import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'
import { nameKeys } from '@/lib/name-keys'
import type { CompareItem } from '../msw/fixtures'

const ALL = '/p/acme/promote?from=staging'

async function compare(path = ALL) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

/** Everything the report offers: one added, two changed and one deletion. */
async function selectEverything() {
  for (const item of ['Select all added', 'Select all changed']) {
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: item }))
  }
  await userEvent.click(screen.getByRole('button', { name: 'Select' }))
  await userEvent.click(
    await screen.findByRole('menuitem', { name: copy.promote.selectAllRemoved('main') }),
  )
}

/** Opens the confirmation over the current selection. */
async function open(count: number) {
  await userEvent.click(screen.getByRole('button', { name: copy.promote.promoteCount(count) }))
  return await screen.findByRole('dialog')
}

describe('the promote screen’s confirmation', () => {
  it('names the count and the two environments in its title', async () => {
    await compare()
    await selectEverything()
    const dialog = await open(4)

    expect(
      within(dialog).getByRole('heading', {
        name: copy.promote.confirmTitle(4, 'staging', 'main'),
      }),
    ).toBeInTheDocument()
  })

  it('counts what it would write and names what it would delete', async () => {
    await compare()
    await selectEverything()
    const dialog = await open(4)

    expect(within(dialog).getByText(copy.promote.willWrite(1, 2, 'main'))).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        copy.promote.willDelete(nameKeys(['notes/old_index (en-US)']), 1, 'main'),
      ),
    ).toBeInTheDocument()
  })

  it('names five deletions in full and counts the rest', async () => {
    // Seven removals, so the sentence has to stop naming and start counting.
    const removals: CompareItem[] = Array.from({ length: 7 }, (_, i) => ({
      ...state.compare[4],
      key: `gone/${String(i).padStart(2, '0')}`,
    }))
    state.compare = removals
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: copy.promote.selectAllRemoved('main') }),
    )
    const dialog = await open(7)

    const named = nameKeys(removals.map((row) => `${row.key} (${row.locale})`))
    expect(named).toContain('and 2 more')
    expect(within(dialog).getByText(copy.promote.willDelete(named, 7, 'main'))).toBeInTheDocument()
  })

  it('says drafts are made, until the publish box says otherwise', async () => {
    await compare()
    await selectEverything()

    let dialog = await open(4)
    expect(within(dialog).getByText(copy.promote.draftsOnly('main'))).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: copy.promote.confirm })).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('checkbox', { name: copy.promote.publishAfter }))
    dialog = await open(4)

    expect(within(dialog).getByText(copy.promote.publishedWith('main'))).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: copy.promote.confirmAndPublish }),
    ).toBeInTheDocument()
  })

  it('offers an optional message, and says where it will be read', async () => {
    await compare()
    await selectEverything()
    const dialog = await open(4)

    const message = within(dialog).getByLabelText(copy.promote.messageLabel)
    expect(message).toHaveValue('')
    expect(
      within(dialog).getByText(copy.promote.messageHelp('main', 'staging')),
    ).toBeInTheDocument()

    await userEvent.type(message, 'Release 2026-09-12')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.promote.confirm }))

    await screen.findByText(copy.promote.promotedInto(4, 'main'))
    expect(state.promotions[0].message).toBe('Release 2026-09-12')
  })
})
