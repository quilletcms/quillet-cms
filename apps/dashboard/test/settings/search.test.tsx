import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** Flips the seeded project's switch before the route loads it. */
function searchIs(enabled: boolean): void {
  const project = state.projects.find((candidate) => candidate.slug === 'acme')!
  project.settings = { search: { enabled } }
}

const toggle = () => screen.findByRole('checkbox', { name: copy.search.label })

describe('/settings — search', () => {
  it('shows the switch on, and the Rebuild button enabled', async () => {
    searchIs(true)
    await renderRoute('/p/acme/settings')
    expect(await toggle()).toBeChecked()
    expect(await screen.findByRole('button', { name: copy.search.rebuild })).toBeEnabled()
  })

  it('confirms before turning it off, and says what turning it off costs', async () => {
    searchIs(true)
    await renderRoute('/p/acme/settings')
    await userEvent.click(await toggle())
    expect(await screen.findByText(copy.search.turnOff)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: copy.search.turnOffConfirm }))
    await waitFor(async () => expect(await toggle()).not.toBeChecked())
  })

  // Its own row, outside the project's form (dashboard redesign §5.7's
  // ruling): the switch saves the moment it moves, and the form's Save changes
  // has nothing to do with it.
  it('saves on its own, without Save changes, and says that it does', async () => {
    searchIs(true)
    await renderRoute('/p/acme/settings')
    const row = screen.getByRole('region', { name: 'Search' })
    expect(within(row).getByText(/Saves as soon as you change it\./)).toBeInTheDocument()
    const save = await screen.findByRole('button', { name: 'Save changes' })
    expect(save.closest('form')).not.toContainElement(await toggle())

    await userEvent.click(await toggle())
    await userEvent.click(await screen.findByRole('button', { name: copy.search.turnOffConfirm }))
    await waitFor(() =>
      expect(state.projects.find((project) => project.slug === 'acme')!.settings).toEqual({
        search: { enabled: false },
      }),
    )
    // Nothing for the form to save afterwards: the switch was never its field.
    expect(save).toBeDisabled()
    expect(screen.getByText('No unsaved changes.')).toBeInTheDocument()
  })

  it('turns it back on without a confirmation', async () => {
    searchIs(false)
    await renderRoute('/p/acme/settings')
    await userEvent.click(await toggle())
    await waitFor(async () => expect(await toggle()).toBeChecked())
    expect(screen.queryByText(copy.search.turnOff)).toBeNull()
  })

  it('disables Rebuild while the switch is off', async () => {
    searchIs(false)
    await renderRoute('/p/acme/settings')
    expect(await screen.findByRole('button', { name: copy.search.rebuild })).toBeDisabled()
  })

  it('reports how many documents were indexed', async () => {
    searchIs(true)
    state.reindexed = { documents: 42, entries: 108 }
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: copy.search.rebuild }))
    expect(await screen.findByText(copy.search.indexed(42))).toBeVisible()
  })

  it('says how often the index may be rebuilt when the limiter refuses', async () => {
    searchIs(true)
    state.reindexLeft = 0
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: copy.search.rebuild }))
    expect(await screen.findByText(copy.search.rebuildRateLimited)).toBeVisible()
  })

  it('is not on screen for an editor, who cannot see the settings page at all', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    // The route resolved rather than erroring or hanging: the editor is shown
    // the owner gate, which is the settings page for anybody who is not one.
    expect(await screen.findByText('Only an owner can change this')).toBeVisible()
    expect(screen.getByText(/The project's name and locales are set by its owners/)).toBeVisible()
    // And neither half of the panel is anywhere on it.
    expect(screen.queryByRole('checkbox', { name: copy.search.label })).toBeNull()
    expect(screen.queryByRole('button', { name: copy.search.rebuild })).toBeNull()
  })
})
