import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** The one header a project page has (spec §3.1). */
const header = () => screen.getByRole('banner')

/** A second project the seeded person is a member of, to switch to. */
function addBeta() {
  state.projects.push({ ...structuredClone(fx.project), id: 'p2', slug: 'beta', name: 'Beta Docs' })
}

async function openProjects() {
  await userEvent.click(within(header()).getByRole('button', { name: 'Acme' }))
  return screen.findByRole('menu')
}

async function openAccount() {
  await userEvent.click(within(header()).getByRole('button', { name: 'Account menu' }))
  return screen.findByRole('menu')
}

describe('the project header', () => {
  it('names the project and the environment it is being read in', async () => {
    await renderRoute('/p/acme/content?env=staging')
    const banner = within(header())
    expect(banner.getByRole('button', { name: 'Acme' })).toBeInTheDocument()
    expect(banner.getByRole('combobox', { name: 'Environment' })).toHaveTextContent('Staging')
  })

  it('leads home from the mark', async () => {
    const { router } = await renderRoute('/p/acme/content')
    const home = within(header()).getByRole('link', { name: 'All projects' })
    expect(home).toHaveAttribute('href', '/')
    await userEvent.click(home)
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('changes the environment from the header and stays on the page', async () => {
    const { router } = await renderRoute('/p/acme/content')
    await userEvent.click(within(header()).getByRole('combobox', { name: 'Environment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'staging' }))
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })
})

describe('the project switcher', () => {
  it('lists the person’s projects with the open one checked', async () => {
    addBeta()
    await renderRoute('/p/acme/content')
    const menu = await openProjects()
    expect(await within(menu).findByRole('menuitemradio', { name: 'Beta Docs' })).not.toBeChecked()
    expect(within(menu).getByRole('menuitemradio', { name: 'Acme' })).toBeChecked()
  })

  it('opens another project at its content', async () => {
    addBeta()
    const { router } = await renderRoute('/p/acme/content?env=staging')
    const menu = await openProjects()
    await userEvent.click(await within(menu).findByRole('menuitemradio', { name: 'Beta Docs' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/beta/content'))
    // Another project has environments of its own: a key from this one could
    // name nothing there, so the switch lands on that project's default.
    expect(router.state.location.search).toEqual({})
    expect(await within(header()).findByRole('button', { name: 'Beta Docs' })).toBeInTheDocument()
  })

  it('offers the list of projects and a new one after them', async () => {
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openProjects()
    expect(within(menu).getByRole('menuitem', { name: 'New project' })).toHaveAttribute(
      'href',
      '/projects/new',
    )
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'All projects' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })
})

describe('the account menu', () => {
  it('is a round button with the person’s initials', async () => {
    await renderRoute('/p/acme/content')
    const button = await within(header()).findByRole('button', { name: 'Account menu' })
    await waitFor(() => expect(button).toHaveTextContent('I'))
  })

  it('says who is signed in and leads to the Account page', async () => {
    await renderRoute('/p/acme/content')
    const menu = await openAccount()
    expect(within(menu).getByText(fx.user.name)).toBeInTheDocument()
    expect(within(menu).getByText(fx.user.email)).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: copy.account })).toHaveAttribute(
      'href',
      '/account',
    )
  })

  it('signs out and lands on the sign-in page', async () => {
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openAccount()
    await userEvent.click(within(menu).getByRole('menuitem', { name: copy.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(state.me).toBeNull()
  })

  // The sign-out failure message, which moving the button must not lose: the
  // cookie may still work, so the page says so and stays.
  it('says why when signing out was refused, and stays', async () => {
    server.use(
      http.post('/api/v1/auth/logout', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The session store is unreachable.' },
          { status: 503 },
        ),
      ),
    )
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openAccount()
    await userEvent.click(within(menu).getByRole('menuitem', { name: copy.signOut }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The session store is unreachable.')
    // Outside the menu, so closing it does not take the reason with it.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent('The session store is unreachable.')
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })

  // Below 640 px the header has no room for the select, so the menu carries
  // the environments at its top (spec §3.6). CSS decides which one shows; the
  // menu's copy has to work on its own.
  it('carries the environments for a narrow window', async () => {
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openAccount()
    const group = within(menu).getByRole('group', { name: 'Environment' })
    expect(within(group).getByRole('menuitemradio', { name: 'Main' })).toBeChecked()
    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Staging' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'staging' }))
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })
})
