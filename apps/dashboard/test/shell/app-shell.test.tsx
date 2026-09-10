import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import { renderRoute, renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { AppShell } from '@/components/shell/app-shell'
import { SidebarSlot, TopBarActions } from '@/components/shell/slots'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { copy } from '@/lib/copy'

describe('the project shell', () => {
  it('lays a project out as a sidebar, a top bar and a content area', async () => {
    await renderRoute('/p/acme/docs')

    const sidebar = screen.getByRole('complementary', { name: 'Project' })
    expect(within(sidebar).getByText('Acme')).toBeInTheDocument()
    expect(within(sidebar).getByRole('combobox', { name: 'Environment' })).toBeInTheDocument()

    // Signing out is chrome, not a document action: it belongs beside the
    // person it signs out, at the foot of the sidebar.
    expect(await within(sidebar).findByText('igor@example.com')).toBeInTheDocument()
    expect(within(sidebar).getByRole('button', { name: copy.signOut })).toBeInTheDocument()

    const topBar = screen.getByRole('banner')
    expect(within(topBar).getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Acme')
    expect(screen.getByRole('main')).toBeInTheDocument()
  })

  it('sends a project on its own to its documents, keeping the environment', async () => {
    const { router } = await renderRoute('/p/acme?env=staging')
    expect(router.state.location.pathname).toBe('/p/acme/docs')
    expect(router.state.location.search).toEqual({ env: 'staging' })
  })

  // A slug the caller is not a member of answers 404 exactly like one that does
  // not exist, and the shell has to say so without claiming the app broke.
  it('says so when the project is not there, or not yours', async () => {
    await renderRoute('/p/nope')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project does not exist, or you are not a member of it.',
    )
  })

  it('says what went wrong when the project cannot be loaded', async () => {
    server.use(
      http.get('/api/v1/projects/:project', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The project store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/p/acme/docs')
    expect(await screen.findByRole('alert')).toHaveTextContent('The project store is unreachable.')
  })

  // Not the same answer as a missing project, because it is not the same fact.
  it('says there is nothing to open when a project has no environments', async () => {
    state.environments = []
    await renderRoute('/p/acme/docs')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project has no environments, so there is nothing to open.',
    )
  })
})

/** A route deep in the shell, saying where it is. */
function OpenDocument() {
  useBreadcrumb([{ label: 'landing/hero' }])
  return null
}

/**
 * A project shell with nothing but the slots being tested inside it.
 *
 * Through a router of its own rather than the app's route tree, because the
 * routes that fill these slots are still to be written: what has to hold now is
 * that whatever a route mounts lands in the sidebar or the top bar, and leaves
 * with the route.
 */
function Harness() {
  const [open, setOpen] = useState(true)
  return (
    <AppShell project={fx.project} environments={fx.environments} env={fx.environments[0]}>
      <button onClick={() => setOpen(false)}>Close the document</button>
      {open ? (
        <>
          <OpenDocument />
          <SidebarSlot>
            <nav aria-label="Documents">
              <a href="/p/acme/docs/landing/hero">Hero</a>
            </nav>
          </SidebarSlot>
          <TopBarActions>
            <button>Save</button>
          </TopBarActions>
        </>
      ) : null}
    </AppShell>
  )
}

function renderHarness() {
  const router = createRouter({
    routeTree: createRootRoute({ component: Harness }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return renderWithProviders(<RouterProvider router={router} />)
}

describe('the shell slots', () => {
  it('mounts what a route puts in them where the layout says they go', async () => {
    renderHarness()

    const tree = await screen.findByRole('navigation', { name: 'Documents' })
    expect(screen.getByRole('complementary', { name: 'Project' })).toContainElement(tree)

    const save = screen.getByRole('button', { name: 'Save' })
    expect(screen.getByRole('banner')).toContainElement(save)
    // Spec §9.2: document actions live in the top bar and nowhere else.
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Save' })).toBeNull()

    // The shell always draws the project first; a route only says what follows.
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(/^Acme\s*\/\s*landing\/hero$/)
  })

  it('clears them when the route that filled them goes away', async () => {
    renderHarness()
    await screen.findByRole('navigation', { name: 'Documents' })

    await userEvent.click(screen.getByRole('button', { name: 'Close the document' }))

    expect(screen.queryByRole('navigation', { name: 'Documents' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Acme')
    expect(screen.queryByText('landing/hero')).toBeNull()
  })
})
