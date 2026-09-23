import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { copy } from '@/lib/copy'

const ALL = '/p/acme/promote?from=staging'

/** Runs the compare the address describes and waits for its table. */
async function compare(path = ALL) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

/** Picks the two changed rows a “Select all changed” can actually promote. */
async function selectChanged() {
  await userEvent.click(screen.getByRole('button', { name: 'Select' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
}

describe('the promote screen’s footer', () => {
  it('counts the selection in the button', async () => {
    await compare()
    await selectChanged()

    // `notes/re_indexing` is a type conflict, which “Select all changed”
    // leaves: two of the three changed rows can be promoted.
    expect(await screen.findByRole('button', { name: copy.promote.promoteCount(2) })).toBeVisible()
  })

  it('refuses at zero, and says why in the button’s own description', async () => {
    await compare()

    const button = screen.getByRole('button', { name: copy.promote.promoteCount(0) })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(copy.promote.selectAtLeastOne)
  })

  it('offers the publish checkbox with the sentence that says what it does', async () => {
    await compare()

    const box = screen.getByRole('checkbox', { name: copy.promote.publishAfter })
    expect(box).not.toBeChecked()
    expect(screen.getByText(copy.promote.publishAfterHelp('main'))).toBeInTheDocument()

    await userEvent.click(box)
    expect(box).toBeChecked()
  })

  it('clears the selection', async () => {
    await compare()
    await selectChanged()
    await screen.findByRole('button', { name: copy.promote.promoteCount(2) })

    await userEvent.click(screen.getByRole('button', { name: copy.promote.clearSelection }))

    expect(await screen.findByRole('button', { name: copy.promote.promoteCount(0) })).toBeVisible()
  })

  it('is absent for a known viewer, with one sentence in its place', async () => {
    state.role = 'viewer'
    await compare()

    expect(screen.getByText(copy.promote.viewersCanCompare)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.promote.promoteCount(0) })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: copy.promote.publishAfter })).toBeNull()
  })

  it('stays up while the role is unknown, and lets the API answer (R31)', async () => {
    // A project read that says nothing about the caller's role — what an API
    // key gets, and what a failed read leaves behind.
    server.use(
      http.get('/api/v1/projects/:project', () =>
        HttpResponse.json({
          ...fx.project,
          role: null,
          limits: { assetMaxBytes: state.assetMaxBytes },
        }),
      ),
    )
    await compare()

    expect(screen.getByRole('button', { name: copy.promote.promoteCount(0) })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: copy.promote.publishAfter })).toBeInTheDocument()
    expect(screen.queryByText(copy.promote.viewersCanCompare)).toBeNull()
  })
})
