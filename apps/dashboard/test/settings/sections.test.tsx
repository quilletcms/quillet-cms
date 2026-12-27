import { afterEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { PANEL_NARROW } from '@/components/shell/shell-panel'

const panel = () => screen.getByRole('complementary', { name: 'Project' })
const sections = () => screen.findByRole('navigation', { name: 'Settings sections' })
const names = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('link')
    .map((link) => link.textContent)

/**
 * The settings sections in the left panel (dashboard redesign §3.3, §5.7):
 * the six pages as a vertical list where the tabs used to be, under the
 * panel's own title.
 */
describe('the settings sections', () => {
  it('are the six pages, in the panel titled Settings, for an owner', async () => {
    await renderRoute('/p/acme/settings')
    const nav = await sections()
    expect(panel()).toContainElement(nav)
    expect(panel().firstElementChild).toHaveTextContent(/^Settings$/)
    expect(names(nav)).toEqual(['Project', 'Environments', 'Keys', 'Access', 'Webhooks', 'Members'])
    // Their addresses do not change.
    expect(within(nav).getByRole('link', { name: 'Project' })).toHaveAttribute(
      'href',
      '/p/acme/settings',
    )
    expect(within(nav).getByRole('link', { name: 'Keys' })).toHaveAttribute(
      'href',
      '/p/acme/settings/keys',
    )
  })

  it('marks the one being looked at, and only that one', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    const nav = await sections()
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual(['Webhooks'])
  })

  it('carry the environment being looked at', async () => {
    await renderRoute('/p/acme/settings?env=staging')
    const nav = await sections()
    expect(within(nav).getByRole('link', { name: 'Members' })).toHaveAttribute(
      'href',
      '/p/acme/settings/members?env=staging',
    )
  })

  it('leave out Keys and Webhooks for a known non-owner, and keep Access', async () => {
    state.role = 'viewer'
    await renderRoute('/p/acme/settings/environments')
    const nav = await sections()
    // Access is everybody's to read; only its controls are an owner's.
    expect(names(nav)).toEqual(['Project', 'Environments', 'Access', 'Members'])
  })

  it('still answer a non-owner who reaches Keys by its address', async () => {
    state.role = 'viewer'
    await renderRoute('/p/acme/settings/keys')
    expect(
      await screen.findByRole('heading', { name: "You can't manage API keys" }),
    ).toBeInTheDocument()
    // The page is still named, above the reason.
    expect(screen.getByRole('heading', { level: 1, name: 'Keys' })).toBeInTheDocument()
    expect(names(await sections())).not.toContain('Keys')
  })

  it.each([
    ['/p/acme/settings', 'Project'],
    ['/p/acme/settings/environments', 'Environments'],
    ['/p/acme/settings/keys', 'Keys'],
    ['/p/acme/settings/access', 'Access'],
    ['/p/acme/settings/webhooks', 'Webhooks'],
    ['/p/acme/settings/members', 'Members'],
  ])('%s starts with its own page header', async (path, title) => {
    await renderRoute(path)
    const main = screen.getByRole('main')
    expect(await within(main).findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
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

describe('the settings sections in a narrow window', () => {
  afterEach(() => {
    window.matchMedia = wide
  })

  it('open from "Show Settings", and close on the way to another section', async () => {
    narrowWindow()
    const { router } = await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Show Settings' }))
    const sheet = await screen.findByRole('dialog', { name: 'Settings' })
    const nav = within(sheet).getByRole('navigation', { name: 'Settings sections' })
    await userEvent.click(within(nav).getByRole('link', { name: 'Keys' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/settings/keys'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })
})
