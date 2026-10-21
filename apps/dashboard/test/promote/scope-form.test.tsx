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

  it('offers every environment on both sides', async () => {
    addPreview()
    await renderRoute('/p/acme/promote?from=staging')

    const from = await screen.findByLabelText('From')
    const to = screen.getByLabelText('To')
    const options = (select: HTMLElement) =>
      within(select)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value)

    expect(options(from)).toEqual(['main', 'staging', 'preview'])
    expect(options(to)).toEqual(['main', 'staging', 'preview'])
  })

  // With two environments, hiding the other side's choice left each select
  // one option, and the direction could not be turned round at all.
  it('swaps the two when To is set to what From was', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    await userEvent.selectOptions(await screen.findByLabelText('To'), 'staging')

    await waitFor(() => expect(screen.getByLabelText('To')).toHaveValue('staging'))
    expect(screen.getByLabelText('From')).toHaveValue('main')
  })

  it('swaps the two when From is set to what To was', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    await userEvent.selectOptions(await screen.findByLabelText('From'), 'main')

    await waitFor(() => expect(screen.getByLabelText('To')).toHaveValue('staging'))
    expect(screen.getByLabelText('From')).toHaveValue('main')
  })

  it('leaves From empty, and nothing to swap, when there is no other environment', async () => {
    state.environments = state.environments.filter((environment) => environment.key === 'main')
    await renderRoute('/p/acme/promote')

    expect(await screen.findByLabelText('From')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Swap From and To' })).toBeDisabled()
  })

  it('swaps the two with the swap button', async () => {
    await renderRoute('/p/acme/promote?from=staging')

    await userEvent.click(await screen.findByRole('button', { name: 'Swap From and To' }))

    await waitFor(() => expect(screen.getByLabelText('To')).toHaveValue('staging'))
    expect(screen.getByLabelText('From')).toHaveValue('main')
  })
})
