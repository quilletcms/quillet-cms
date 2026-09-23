import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** A third environment, so "never the same on both sides" has something to hide. */
function addPreview() {
  state.environments.push({
    id: 'e3',
    key: 'preview',
    name: 'Preview',
    isDefault: false,
    previewUrl: null,
    createdAt: '2026-09-10T09:00:00.000Z',
  })
}

/** `?scope=` as the address carries it: JSON, which is what the router parses. */
function scopeSearch(prefixes: string[]): string {
  return encodeURIComponent(JSON.stringify(prefixes.map((prefix) => ({ prefix }))))
}

describe('the promote screen’s setup form', () => {
  it('says what to do before the first compare', async () => {
    await renderRoute('/p/acme/promote')

    expect(await screen.findByText(copy.promote.choose)).toBeInTheDocument()
    expect(screen.getByText(copy.promote.chooseHelp)).toBeInTheDocument()
    // Nothing has been compared, so there is no table to filter.
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('puts a refused folder under that row’s own input', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    const folder = await screen.findByLabelText('Folder')
    await userEvent.type(folder, 'landing')
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))

    await waitFor(() =>
      expect(folder).toHaveAccessibleDescription(
        /Use a folder path ending in a slash, such as docs\/guides\/\./,
      ),
    )
  })

  it('appends a folder row', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    await userEvent.click(await screen.findByRole('button', { name: 'Add folder' }))
    expect(screen.getAllByLabelText('Folder')).toHaveLength(2)
  })

  it('stops at fifty folders, with the reason on the button', async () => {
    // The cap through the address rather than through fifty clicks: the button
    // is the thing under test, not the loop that gets to it.
    const full = Array.from({ length: 50 }, (_, i) => `f${i}/`)
    await renderRoute(`/p/acme/promote?from=staging&scope=${scopeSearch(full)}`)

    const add = await screen.findByRole('button', { name: 'Add folder' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription(copy.promote.maxFolders)
  })

  it('refuses to leave a row with no locale at all', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    const locales = await screen.findByRole('group', { name: 'Locales' })
    await userEvent.click(within(locales).getByRole('checkbox', { name: 'de-DE' }))
    expect(within(locales).getByRole('checkbox', { name: 'de-DE' })).not.toBeChecked()

    await userEvent.click(within(locales).getByRole('checkbox', { name: 'en-US' }))
    // The last one on stays on, and the group says why.
    expect(within(locales).getByRole('checkbox', { name: 'en-US' })).toBeChecked()
    expect(screen.getByText(copy.promote.keepOneLocale)).toBeInTheDocument()
  })

  it('never offers the same environment on both sides', async () => {
    addPreview()
    await renderRoute('/p/acme/promote?from=staging')

    const from = await screen.findByLabelText('From')
    const to = screen.getByLabelText('To')
    const options = (select: HTMLElement) =>
      within(select)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value)

    expect(options(from)).toEqual(['staging', 'preview'])
    expect(options(to)).toEqual(['main', 'preview'])
  })
})
