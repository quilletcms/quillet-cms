import { afterEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { PANEL_NARROW } from '@/components/shell/shell-panel'

const panel = () => screen.getByRole('complementary', { name: 'Project' })

describe('the left panel', () => {
  it('is absent, not empty, on a section with nothing to navigate by', async () => {
    await renderRoute('/p/acme/components')
    await screen.findByRole('heading', { name: 'Components' })
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Show / })).toBeNull()
  })

  it('holds the document tree on Content, under the section’s name', async () => {
    await renderRoute('/p/acme/content')
    const tree = await screen.findByRole('tree', { name: 'Documents' })
    expect(panel()).toContainElement(tree)
    // The title row is the first thing in the panel, above what scrolls.
    expect(panel().firstElementChild).toHaveTextContent(/^Content$/)
    // Beside the page, not inside it.
    expect(screen.getByRole('main')).not.toContainElement(panel())
  })

  it('holds the folders on Media, under the section’s name', async () => {
    await renderRoute('/p/acme/media')
    await waitFor(() => expect(panel().firstElementChild).toHaveTextContent(/^Media$/))
  })

  it('goes with the section that filled it', async () => {
    await renderRoute('/p/acme/content')
    await screen.findByRole('tree', { name: 'Documents' })
    const sections = screen.getByRole('navigation', { name: 'Project sections' })
    await userEvent.click(within(sections).getByRole('link', { name: 'Components' }))
    await screen.findByRole('heading', { name: 'Components' })
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
  })
})

describe('closing the left panel', () => {
  it('hides it behind the button in the sections’ row, and brings it back', async () => {
    await renderRoute('/p/acme/content')
    await screen.findByRole('tree', { name: 'Documents' })

    await userEvent.click(screen.getByRole('button', { name: 'Hide Content' }))
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
    const show = screen.getByRole('button', { name: 'Show Content' })
    // The keyboard goes with the control, not to the top of the page.
    expect(show).toHaveFocus()

    await userEvent.click(show)
    // Beside the page again, not over it.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await within(panel()).findByRole('tree', { name: 'Documents' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show Content' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Hide Content' })).toHaveFocus()
  })

  it('stays closed the next time the dashboard opens', async () => {
    window.localStorage.setItem('quillet.panel.left', 'closed')
    await renderRoute('/p/acme/content')
    await screen.findByRole('button', { name: 'Show Content' })
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
  })
})

const wide = window.matchMedia

/** A window under 1024 px: only the panel's own query says so. */
function narrowWindow() {
  window.matchMedia = ((query: string) =>
    ({
      matches: query === PANEL_NARROW,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia
}

describe('the left panel in a narrow window', () => {
  afterEach(() => {
    window.matchMedia = wide
  })

  it('folds behind a button at the start of the sections, and opens as a sheet', async () => {
    narrowWindow()
    await renderRoute('/p/acme/content')

    const show = await screen.findByRole('button', { name: 'Show Content' })
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
    // In the sections' row, before the first section.
    const sections = screen.getByRole('navigation', { name: 'Project sections' })
    expect(show.compareDocumentPosition(sections) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await userEvent.click(show)
    const sheet = await screen.findByRole('dialog', { name: 'Content' })
    // The same landmark, the same tree: only where it is drawn changes.
    const aside = within(sheet).getByRole('complementary', { name: 'Project' })
    expect(await within(aside).findByRole('tree', { name: 'Documents' })).toBeInTheDocument()
  })

  it('gets out of the way once a document is opened from it', async () => {
    narrowWindow()
    const { router } = await renderRoute('/p/acme/content?prefix=landing%2F')

    await userEvent.click(await screen.findByRole('button', { name: 'Show Content' }))
    const sheet = await screen.findByRole('dialog', { name: 'Content' })
    const instances = await within(sheet).findByRole('tree', { name: 'Component instances' })
    const hero = await within(instances).findByRole('treeitem', { name: 'hero' })
    // The row's link, which is what a pointer lands on inside the row.
    await userEvent.click(within(hero).getByRole('link'))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Content' })).toBeNull())
    // On the page that just opened, as any other change of page leaves it.
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  it('stays closed on the way back to the page it was opened on', async () => {
    narrowWindow()
    const { router } = await renderRoute('/p/acme/content?prefix=landing%2F')

    await userEvent.click(await screen.findByRole('button', { name: 'Show Content' }))
    const sheet = await screen.findByRole('dialog', { name: 'Content' })
    const instances = await within(sheet).findByRole('tree', { name: 'Component instances' })
    const hero = await within(instances).findByRole('treeitem', { name: 'hero' })
    await userEvent.click(within(hero).getByRole('link'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Content' })).toBeNull())

    router.history.back()
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content'))
    await screen.findByRole('button', { name: 'Show Content', hidden: true })
    // Closed by the page changing is closed: coming back is not reopening it.
    expect(screen.queryByRole('dialog', { name: 'Content' })).toBeNull()
  })

  it('offers nothing to show on a section with no panel', async () => {
    narrowWindow()
    await renderRoute('/p/acme/components')
    await screen.findByRole('heading', { name: 'Components' })
    expect(screen.queryByRole('button', { name: /^Show / })).toBeNull()
  })
})
