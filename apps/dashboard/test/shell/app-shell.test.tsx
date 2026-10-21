import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import { renderRoute, renderWithProviders } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { routeTree } from '@/routeTree.gen'
import { AppShell } from '@/components/shell/app-shell'
import { SidebarSlot, TopBarActions } from '@/components/shell/slots'
import { useBreadcrumb, useShellPanel } from '@/components/shell/use-shell-slots'
import { useRouteFocus } from '@/components/shell/use-route-focus'
import { copy } from '@/lib/copy'

/**
 * The state component a failed or unfinished route drew, and the landmark it
 * has to be inside.
 *
 * When the loader throws, `AppShell` never renders — so if the state component
 * is not wrapped in a `<main>` of its own the document has no landmarks at all,
 * and the page cannot be navigated by anybody using a screen reader (§9.4).
 */
function statusInMain(role: 'alert' | 'status') {
  return within(screen.getByRole('main')).getByRole(role)
}

/** A way out that trying again does not offer. */
const allProjects = () => screen.getByRole('link', { name: 'All projects' })

describe('the project shell', () => {
  it('lays a project out as a header, section tabs, a panel and a content area', async () => {
    await renderRoute('/p/acme/content')

    // Where you are and who you are, in one row across the top (spec §3.1).
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('button', { name: 'Acme' })).toBeInTheDocument()
    expect(within(header).getByRole('combobox', { name: 'Environment' })).toBeInTheDocument()

    // Signing out is chrome, not a document action: it belongs with the
    // person it signs out, behind their initials in the header's corner.
    await userEvent.click(within(header).getByRole('button', { name: 'Account menu' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('igor@example.com')).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: copy.signOut })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    // The sections are a row of their own under the header (spec §3.2), and
    // the panel beside the page holds what the section navigates by (§3.3).
    const sections = screen.getByRole('navigation', { name: 'Project sections' })
    expect(header).not.toContainElement(sections)
    const panel = screen.getByRole('complementary', { name: 'Project' })
    expect(panel).not.toContainElement(sections)
    expect(within(panel).getByRole('tree', { name: 'Documents' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toBeInTheDocument()
    // An index page has no actions, so no page bar and no breadcrumb drawn
    // (spec §3.4's ruling).
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
  })

  it('draws a page bar over a document, holding where it is and what can be done', async () => {
    await renderRoute('/p/acme/content/landing/hero')
    const save = await screen.findByRole('button', { name: 'Save' })
    const bar = screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
    expect(bar).toContainElement(save)
    // The document by its title, once it has loaded (spec §5.3) — and no
    // project crumb before it: the header's switcher already names the
    // project, and at 1024 px with the panel open the bar could not hold both
    // (spec §3.4).
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    await waitFor(() => expect(breadcrumb).toHaveTextContent(/^landing\s*\/\s*Hero$/))
    // At the top of the page and staying there as the page scrolls under it:
    // 56 px from 640 up, and at least that below, where the actions take a
    // row of their own rather than pushing the page sideways.
    expect(screen.getByRole('main')).toContainElement(bar)
    expect(bar).toHaveClass('sticky', 'top-0', 'min-h-14', 'sm:h-14')
  })

  it('draws no page bar on an index page, and still names the tab after it', async () => {
    await renderRoute('/p/acme/media')
    await waitFor(() => expect(document.title).toBe('Media · Acme · Quillet'))
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
  })

  // Review Focus 1: the switcher moved to the header, and a document open
  // under it has to survive the move from one environment to the next.
  it('changes the environment over an open document and stays on it', async () => {
    const { router } = await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('button', { name: 'Save' })
    await userEvent.click(
      within(screen.getByRole('banner')).getByRole('combobox', { name: 'Environment' }),
    )
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ env: 'staging' }))
    expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero')
  })

  it('sends a project on its own to its documents, keeping the environment', async () => {
    const { router } = await renderRoute('/p/acme?env=staging')
    expect(router.state.location.pathname).toBe('/p/acme/content')
    expect(router.state.location.search).toEqual({ env: 'staging' })
  })

  // A slug the caller is not a member of answers 404 exactly like one that does
  // not exist, and the shell has to say so without claiming the app broke.
  it('says so when the project is not there, or not yours', async () => {
    await renderRoute('/p/nope')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project does not exist, or you are not a member of it.',
    )
    expect(statusInMain('alert')).toBeInTheDocument()
    // A project that does not exist will not exist on a second attempt, so the
    // screen has to offer somewhere to go as well as something to press.
    expect(allProjects()).toHaveAttribute('href', '/')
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
    await renderRoute('/p/acme/content')
    expect(await screen.findByRole('alert')).toHaveTextContent('The project store is unreachable.')
    expect(statusInMain('alert')).toBeInTheDocument()
    expect(allProjects()).toHaveAttribute('href', '/')
  })

  // Not the same answer as a missing project, because it is not the same fact.
  it('says there is nothing to open when a project has no environments', async () => {
    state.environments = []
    await renderRoute('/p/acme/content')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This project has no environments, so there is nothing to open.',
    )
    expect(statusInMain('alert')).toBeInTheDocument()
    expect(allProjects()).toHaveAttribute('href', '/')
  })

  it('says the project is loading, in a page a screen reader can navigate', async () => {
    // Held until the loading state has been seen, rather than for a number
    // of milliseconds the render below may or may not fit into.
    const project = gate()
    server.use(
      http.get('/api/v1/projects/:project', async () => {
        await project.held
        return HttpResponse.json(fx.project)
      }),
    )
    // Rendered without waiting for the loader, and with the router's grace
    // period turned off, because the pending state is the one this is about.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      routeTree,
      context: { queryClient },
      history: createMemoryHistory({ initialEntries: ['/p/acme/content'] }),
      defaultPendingMs: 0,
    })
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('status', { name: 'Loading the project' })).toBeInTheDocument()
    expect(statusInMain('status')).toBeInTheDocument()
    // And then the shell itself, once the project arrives.
    project.release()
    expect(await screen.findByRole('banner')).toBeInTheDocument()
  })
})

/** A route deep in the shell, saying where it is and naming its panel. */
function OpenDocument() {
  useBreadcrumb([{ label: 'landing/hero' }])
  useShellPanel('Content')
  return null
}

/**
 * A project shell with nothing but the slots being tested inside it.
 *
 * Through a router of its own rather than the app's route tree, because the
 * routes that fill these slots are still to be written: what has to hold now is
 * that whatever a route mounts lands in the panel or the page bar, and leaves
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
              <a href="/p/acme/content/landing/hero">Hero</a>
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
    const panel = screen.getByRole('complementary', { name: 'Project' })
    expect(panel).toContainElement(tree)
    expect(panel.firstElementChild).toHaveTextContent(/^Content$/)

    // The bar the breadcrumb opens, at the top of the page (spec §3.4): the
    // project header above is the page's banner, and holds no document action.
    const save = screen.getByRole('button', { name: 'Save' })
    const pageBar = screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
    expect(pageBar).toContainElement(save)
    expect(screen.getByRole('main')).toContainElement(pageBar)
    expect(screen.getByRole('banner')).not.toContainElement(save)
    // Spec §9.2: document actions live in the page bar and nowhere else —
    // one Save, not one in the bar and another in the page under it.
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1)

    // The route's trail and nothing before it: the project is the header's to
    // name (spec §3.4), and the tab still says it (`ShellDocumentTitle`).
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(/^landing\/hero$/)
    expect(document.title).toBe('landing/hero · Acme · Quillet')
  })

  it('clears them when the route that filled them goes away', async () => {
    renderHarness()
    await screen.findByRole('navigation', { name: 'Documents' })

    await userEvent.click(screen.getByRole('button', { name: 'Close the document' }))

    expect(screen.queryByRole('navigation', { name: 'Documents' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    // Nothing left to hold, so neither is drawn: no empty panel, no bar with
    // a breadcrumb and no actions (spec §3.3, §3.4).
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
    expect(screen.queryByText('landing/hero')).toBeNull()
    expect(document.title).toBe('Acme · Quillet')
  })
})

/**
 * `useRouteFocus` with nothing around it: a content landmark and two buttons,
 * one changing the search and one the pathname. The root component stays
 * mounted across both, so the button pressed is still there to hold focus.
 */
function FocusHarness() {
  const navigate = useNavigate()
  const content = useRef<HTMLElement>(null)
  useRouteFocus(content)
  return (
    <>
      <button onClick={() => void navigate({ href: '/?tab=other' })}>Other tab</button>
      <button onClick={() => void navigate({ href: '/other' })}>Other page</button>
      <main ref={content} tabIndex={-1}>
        <Outlet />
      </main>
    </>
  )
}

function renderFocusHarness() {
  const root = createRootRoute({ component: FocusHarness })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/', component: () => null }),
    createRoute({ getParentRoute: () => root, path: '/other', component: () => null }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return { router, ...renderWithProviders(<RouterProvider router={router} />) }
}

/**
 * The landmarks a page has, and where focus goes as the address changes
 * (spec §9.4).
 *
 * A screen reader user finds the page by its landmarks and a keyboard user by
 * what has focus; neither is something axe can check on a static tree, so each
 * path is walked with real key events and asserted on the only thing a
 * keyboard user can observe.
 */
describe('landmarks and focus', () => {
  it('offers a skip link that lands in the content', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.tab()
    const link = screen.getByRole('link', { name: 'Skip to content' })
    expect(link).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('leaves focus where the browser put it on the first load', async () => {
    await renderRoute('/p/acme/content')
    await screen.findByRole('tree', { name: 'Documents' })
    expect(document.body).toHaveFocus()
  })

  it('moves focus to the content on a route change', async () => {
    await renderRoute('/p/acme/content')
    const nav = screen.getByRole('navigation', { name: 'Project sections' })
    await userEvent.click(within(nav).getByRole('link', { name: 'Components' }))
    await screen.findByRole('heading', { name: 'Components' })
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  // The pathname rule on its own, through a router of its own: every
  // search-only control in the shell either sits in the tree, which keeps
  // focus by another rule, or is a Radix select, which hands focus back to
  // its trigger after the navigation has already landed — so neither can
  // tell a hook keyed on the pathname from one keyed on the whole address.
  it('moves focus on a change of pathname and not on a change of search', async () => {
    const { router } = renderFocusHarness()
    const other = await screen.findByRole('button', { name: 'Other tab' })
    other.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'other' }))
    expect(other).toHaveFocus()

    const away = screen.getByRole('button', { name: 'Other page' })
    away.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'))
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  // The tree is a widget that keeps its own focus while it drives the page:
  // opening a document from a row, or leaving its folder from the open
  // document, changes the address, and the row is where a keyboard user is.
  // Back to a level the tree has already drawn, because that is the order
  // that goes wrong: the tree lands on the row in the same commit as the
  // route changes, and the content would take focus from it a moment later.
  it('leaves the tree alone when a row changed the route', async () => {
    const { router } = await renderRoute('/p/acme/content')
    const landing = await screen.findByRole('treeitem', { name: /landing/ })
    landing.focus()
    await userEvent.keyboard('{ArrowRight}')
    const hero = await within(
      await screen.findByRole('tree', { name: 'Component instances' }),
    ).findByRole('treeitem', {
      name: 'hero',
    })
    await waitFor(() => expect(hero).toHaveFocus())

    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero'))
    await screen.findByRole('complementary', { name: 'About this document' })
    expect(hero).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content'))
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
    await screen.findByRole('heading', { name: 'Content' })
    expect(document.activeElement).toHaveAttribute('role', 'treeitem')
  })

  it('has exactly one main landmark in every route state', async () => {
    // A project that is not there, or not yours: the shell never renders.
    await renderRoute('/p/nope/content')
    await screen.findByRole('alert')
    expect(screen.getAllByRole('main')).toHaveLength(1)
    cleanup()

    // An address the router has no route for at all.
    await renderRoute('/nonsense')
    await screen.findByRole('heading', { name: 'Page not found' })
    expect(screen.getAllByRole('main')).toHaveLength(1)
    cleanup()

    // The session guard threw something that is not a 401.
    server.use(
      http.get('/api/v1/auth/me', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The session store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/p/acme/content')
    await screen.findByRole('alert')
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })
})

/**
 * The content section is called Content (spec §4.1).
 *
 * Not an invention: delivery already serves these at
 * `/d/v1/:project/:env/content/:key`. The management API and the CLI go on
 * saying "documents", which is what they store, and the URL stays `/docs` —
 * the segment is not something anybody reads.
 */
it('calls the content section Content, as delivery does', async () => {
  await renderRoute(`/p/${fx.project.slug}/content`)
  expect(await screen.findByRole('link', { name: 'Content' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Documents' })).toBeNull()
})

it('serves content at /content', async () => {
  await renderRoute(`/p/${fx.project.slug}/content`)
  // The sections are drawn by the content layout and by nothing else, so
  // finding one is what proves the route matched rather than fell through.
  expect(await screen.findByRole('tree', { name: 'Documents' })).toBeInTheDocument()
})

it('no longer serves the old /docs path', async () => {
  await renderRoute(`/p/${fx.project.slug}/docs`)
  // A clean break (spec §3): nothing is served there, so the layout that draws
  // the tree never mounts.
  await waitFor(() => expect(screen.queryByRole('tree', { name: 'Documents' })).toBeNull())
})
