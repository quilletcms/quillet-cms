import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'
import { windowWidth } from '../window-width'

/** The one header a project page has (spec §3.1). */
const header = () => screen.getByRole('banner')

/** A second project the seeded person is a member of, to switch to. */
function addBeta() {
  state.projects.push({ ...structuredClone(fx.project), id: 'p2', slug: 'beta', name: 'Beta Docs' })
}

/** The API refusing to end the session, in its own words. */
function refuseLogout() {
  server.use(
    http.post('/api/v1/auth/logout', () =>
      HttpResponse.json(
        { error: 'internal', message: 'The session store is unreachable.' },
        { status: 503 },
      ),
    ),
  )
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

  // jsdom has no layout, so the classes are the assertion: the Button base is
  // `shrink-0`, and a trigger that cannot shrink holds a long name at full
  // width and pushes the header past a phone's edge (spec §3.6).
  it('gives way to a long name rather than widening the header', async () => {
    await renderRoute('/p/acme/content')
    const trigger = within(header()).getByRole('button', { name: 'Acme' })
    expect(trigger).toHaveClass('shrink', 'min-w-0')
    expect(trigger).not.toHaveClass('shrink-0')
    expect(within(trigger).getByText('Acme')).toHaveClass('truncate')
  })

  // Not modal, as every menu here: a modal one puts `aria-hidden` over the
  // whole page behind it, focusable controls and all (axe: aria-hidden-focus).
  it('leaves the page behind it alone while open', async () => {
    const { container } = await renderRoute('/p/acme/content')
    await openProjects()
    expect(container).not.toHaveAttribute('aria-hidden')
  })

  // The open project is a checked radio, and Radix reports choosing it again
  // as a change: going "to" it dropped `?env=` and left the page the person
  // was on for the content index's default environment.
  it('stays put when the open project is chosen again', async () => {
    const { router } = await renderRoute('/p/acme/content/landing/hero?env=staging')
    const menu = await openProjects()
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Acme' }))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero')
    expect(router.state.location.search).toEqual({ env: 'staging' })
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

  // A neutral fill rather than the foreground colour, which in the dark theme
  // is near white: the mockups' circle is dark on both (content-dark.png).
  it('draws the circle in a fill that reads in both themes', async () => {
    await renderRoute('/p/acme/content')
    const button = within(header()).getByRole('button', { name: 'Account menu' })
    expect(button).toHaveClass('rounded-full', 'dark:bg-muted', 'dark:text-foreground')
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
    refuseLogout()
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openAccount()
    await userEvent.click(within(menu).getByRole('menuitem', { name: copy.signOut }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The session store is unreachable.')
    // Outside the menu, so closing it does not take the reason with it.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent('The session store is unreachable.')
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })

  // The sentence sits over the top of the page, where the editor's Save and
  // Publish are, so it must not be able to stay there for good.
  it('lets the person put the refusal away, and hands focus back', async () => {
    refuseLogout()
    await renderRoute('/p/acme/content')
    const menu = await openAccount()
    await userEvent.click(within(menu).getByRole('menuitem', { name: copy.signOut }))
    await screen.findByRole('alert')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(header()).getByRole('button', { name: 'Account menu' })).toHaveFocus()
  })

  it('clears the refusal when the menu opens again', async () => {
    refuseLogout()
    await renderRoute('/p/acme/content')
    const menu = await openAccount()
    await userEvent.click(within(menu).getByRole('menuitem', { name: copy.signOut }))
    await screen.findByRole('alert')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    await openAccount()
    // `hidden` too: gone from the page, not merely from the accessibility tree.
    expect(screen.queryByRole('alert', { hidden: true })).toBeNull()
  })

  it('draws no empty line for a person with no name', async () => {
    state.me = { ...fx.user, name: '' }
    await renderRoute('/p/acme/content')
    const menu = await openAccount()
    const email = within(menu).getByText(fx.user.email)
    expect(email.parentElement!.children).toHaveLength(1)
  })

  it('leaves the page behind it alone while open', async () => {
    const { container } = await renderRoute('/p/acme/content')
    await openAccount()
    expect(container).not.toHaveAttribute('aria-hidden')
  })

  // Below 640 px the header has no room for the select, so the menu carries
  // the environments at its top (spec §3.6).
  it('carries the environments for a narrow window', async () => {
    windowWidth(390)
    const { router } = await renderRoute('/p/acme/content')
    const menu = await openAccount()
    const group = within(menu).getByRole('group', { name: 'Environment' })
    expect(within(group).getByRole('menuitemradio', { name: 'Main' })).toBeChecked()
    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Staging' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'staging' }))
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })

  // From 640 px the header shows both itself, and the menu's copies are not
  // drawn at all — hidden with CSS, they were still items, and typeahead
  // landed on "Search content" or an environment nobody could see.
  it('holds only the person from 640 px up', async () => {
    windowWidth(640)
    await renderRoute('/p/acme/content')
    const menu = await openAccount()
    expect(within(menu).queryByRole('group', { name: 'Environment', hidden: true })).toBeNull()
    expect(within(menu).queryByText('Search content')).toBeNull()
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([copy.account, copy.signOut])
  })
})
