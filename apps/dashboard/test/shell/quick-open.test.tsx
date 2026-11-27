import { describe, expect, it, onTestFinished } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { preferJsonView, renderRoute } from '../render'
import { server } from '../msw/server'
import { fx } from '../msw/fixtures'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { windowWidth } from '../window-width'

/** The one header a project page has (spec §3.1). */
const header = () => screen.getByRole('banner')
const dialog = () => screen.findByRole('dialog', { name: 'Search content' })

/**
 * A document written in both locales, its titles different, so one entry per
 * key — under the default locale's title — is something a test can see.
 */
function seedPrivacy() {
  state.documents.set(
    documentId('legal/privacy', 'en-US'),
    fx.documentView({ key: 'legal/privacy', title: 'Privacy policy' }),
  )
  state.documents.set(
    documentId('legal/privacy', 'de-DE'),
    fx.documentView({ key: 'legal/privacy', locale: 'de-DE', title: 'Datenschutz' }),
  )
}

/** The environment of every listing read, off the wire. */
function recordListings(): string[] {
  const envs: string[] = []
  const record = ({ request }: { request: Request }) => {
    const match = new URL(request.url).pathname.match(/\/envs\/([^/]+)\/documents$/)
    if (match) envs.push(match[1])
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return envs
}

describe('quick open', () => {
  it('is a button in the header named for what it does', async () => {
    await renderRoute('/p/acme/content')
    const button = within(header()).getByRole('button', { name: 'Search content' })
    // jsdom is not a Mac, so the hint is spelled the way everybody else reads it.
    expect(button).toHaveTextContent('Ctrl K')
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K')
  })

  it('finds a document by its title and opens it in the environment', async () => {
    seedPrivacy()
    const listings = recordListings()
    const { router } = await renderRoute('/p/acme/content?env=staging')
    await userEvent.click(within(header()).getByRole('button', { name: 'Search content' }))
    const search = await dialog()

    expect(within(search).getByRole('listbox', { name: 'Documents and sections' })).toBeVisible()
    await userEvent.type(within(search).getByRole('combobox', { name: 'Search content' }), 'pri')
    const option = await within(search).findByRole('option', { name: /Privacy policy/ })
    // One entry per document, under the default locale's title.
    expect(within(search).getAllByRole('option', { name: /legal\/privacy/ })).toHaveLength(1)
    expect(within(search).queryByText('Datenschutz')).toBeNull()
    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(listings).toContain('staging')

    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/legal/privacy'),
    )
    expect(router.state.location.search).toEqual({ env: 'staging' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // On the page that arrived, as after any other change of page.
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  it('does not offer a lake as a document', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/content')
    await userEvent.click(within(header()).getByRole('button', { name: 'Search content' }))
    const search = await dialog()
    // The copies are in, so the empty answer below is about the lake itself.
    expect(await within(search).findByRole('option', { name: /Card declined/ })).toBeVisible()

    await userEvent.type(
      within(search).getByRole('combobox', { name: 'Search content' }),
      'checkout',
    )
    expect(await within(search).findByText('Nothing matches.')).toBeVisible()
  })

  it('hands focus back to its button when put away', async () => {
    await renderRoute('/p/acme/content')
    const button = within(header()).getByRole('button', { name: 'Search content' })
    await userEvent.click(button)
    await dialog()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('opens with Ctrl+K', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(await dialog()).toBeInTheDocument()
  })

  // Held down, the key repeats: one press is one open, not a flicker.
  it('ignores the repeats of a held Ctrl+K', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.keyboard('{Control>}k{/Control}')
    const search = await dialog()
    // The browser's auto-repeat, landing in the dialog's own field, where a
    // fresh press would close it.
    fireEvent.keyDown(within(search).getByRole('combobox'), {
      key: 'k',
      ctrlKey: true,
      repeat: true,
    })
    expect(screen.getByRole('dialog', { name: 'Search content' })).toBeInTheDocument()
  })

  it('puts itself away with Ctrl+K from its own field', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.keyboard('{Control>}k{/Control}')
    await dialog()
    await userEvent.keyboard('{Control>}k{/Control}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // Another dialog is unfinished work of its own, and a second layer over it
  // would leave two to put away.
  it('does not open over another dialog', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Document' }))
    const other = await screen.findByRole('dialog')
    // On a button, so it is the open dialog that stops it and not a text field.
    within(other).getAllByRole('button')[0].focus()
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog', { name: 'Search content' })).toBeNull()
  })

  // A text field has its own use for the keys, and somebody typing in one
  // has not asked to leave it.
  it('leaves Ctrl+K to a document’s text field', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/content/landing/hero?locale=en-US')
    const field = await screen.findByLabelText('Title')
    await userEvent.click(field)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog', { name: 'Search content' })).toBeNull()
    expect(field).toHaveFocus()
  })

  it('goes to a section, keeping the environment', async () => {
    const { router } = await renderRoute('/p/acme/content?env=staging')
    await userEvent.keyboard('{Control>}k{/Control}')
    const search = await dialog()
    await userEvent.click(within(search).getByRole('option', { name: 'Media' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/media'))
    expect(router.state.location.search).toEqual({ env: 'staging' })
  })

  it('offers the Data lakes section', async () => {
    const { router } = await renderRoute('/p/acme/content')
    await userEvent.keyboard('{Control>}k{/Control}')
    const search = await dialog()
    await userEvent.type(within(search).getByRole('combobox', { name: 'Search content' }), 'lakes')
    expect(await within(search).findByRole('option', { name: 'Data lakes' })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/lakes'))
  })

  // Below 640 px the header has no room for the button, so the account menu
  // carries it (spec §3.6).
  it('opens from the account menu for a narrow window', async () => {
    windowWidth(390)
    await renderRoute('/p/acme/content')
    await userEvent.click(within(header()).getByRole('button', { name: 'Account menu' }))
    const menu = await screen.findByRole('menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Search content' }))
    expect(await dialog()).toBeInTheDocument()

    // And back to the button the menu came from, which is still there to
    // return to — the item that opened it is not.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(within(header()).getByRole('button', { name: 'Account menu' })).toHaveFocus(),
    )
  })
})
