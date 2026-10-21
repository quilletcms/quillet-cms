import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { PreviewMenu } from '@/components/editor/preview-menu'
import { copy } from '@/lib/copy'

/** A tab handle that records what was done to it. */
function fakeTab() {
  return { location: { replace: vi.fn() }, close: vi.fn(), opener: {} as unknown }
}

/**
 * The website preview, as the editor's Preview menu offers it: item "On
 * website" (spec §5.3). What it does once pressed is `useWebsitePreview`'s,
 * and unchanged from the button it used to be.
 */
describe('Preview › On website', () => {
  let open: ReturnType<typeof vi.fn>

  beforeEach(() => {
    open = vi.fn(() => fakeTab())
    vi.stubGlobal('open', open)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const render = (env: string) =>
    renderWithProviders(
      <PreviewMenu slug="acme" env={env} documentKey="landing/hero" locale="en-US" />,
    )

  /** Opens the menu and hands back its "On website" item. */
  async function item() {
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    return within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'On website' })
  }

  /**
   * The item once the environment list has landed.
   *
   * It draws before the list does — the editor is on screen while the shell's
   * query is still in flight — and until an environment is *known* to have a
   * preview URL the item refuses the press. In the app the shell route has
   * already loaded the list by the time an editor renders; here the wait is
   * what stands in for that.
   */
  async function enabled() {
    const found = await item()
    await waitFor(() => expect(found).not.toHaveAttribute('aria-disabled'))
    return found
  }

  it('opens a tab synchronously, then navigates it to the minted url', async () => {
    render('staging')
    await userEvent.click(await enabled())

    // The tab is opened in the click itself, before anything is awaited: a
    // browser only lets a script open one while it is handling a gesture, and
    // a tab opened after the mint resolved would be blocked as a pop-up.
    expect(open).toHaveBeenCalledTimes(1)
    const tab = open.mock.results[0].value

    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledTimes(1))
    const url = new URL(tab.location.replace.mock.calls[0][0] as string)
    expect(url.origin + url.pathname).toBe('https://staging.example.com/api/preview')
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
    expect(url.searchParams.get('token')).toMatch(/^qp_/)
    expect(tab.close).not.toHaveBeenCalled()
    // And the token never reaches the page.
    expect(document.body.textContent).not.toContain('qp_')
  })

  it('clears the opened tab’s opener, so the site cannot reach back', async () => {
    render('staging')
    await userEvent.click(await enabled())
    expect(open.mock.results[0].value.opener).toBeNull()
  })

  it('closes the tab and shows the API’s sentence when the mint fails', async () => {
    // The double's own rate limiter, rather than a handler written here: it
    // answers the sentence the API answers, which is the whole assertion.
    state.previewMintsLeft = 0
    render('staging')
    await userEvent.click(await enabled())
    const tab = open.mock.results[0].value

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in a minute.',
    )
    // The blank tab does not stay open in front of a message on the page behind it.
    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1))
    expect(tab.location.replace).not.toHaveBeenCalled()
  })

  it('is unavailable, and says why, when the environment has no preview URL', async () => {
    render('main') // the fixture's default environment: previewUrl null
    const found = await item()
    expect(found).toHaveAttribute('aria-disabled', 'true')
    expect(found).toHaveAccessibleDescription(copy.setPreviewUrlFirst)
    // Written in the menu too: an item has no tooltip to hold the reason.
    expect(within(screen.getByRole('menu')).getByText(copy.setPreviewUrlFirst)).toBeVisible()

    await userEvent.click(found)
    expect(open).not.toHaveBeenCalled()
  })

  // Reachable while it is unavailable: a disabled menu item is skipped by the
  // arrow keys, and a keyboard or screen-reader user would never hear why.
  it('can be reached with the arrow keys while unavailable, and choosing it opens nothing', async () => {
    render('main')
    const found = await item()
    await userEvent.keyboard('{ArrowDown}')
    expect(found).toHaveFocus()
    expect(found).toHaveAttribute('aria-disabled', 'true')
    expect(found).toHaveAccessibleDescription(copy.setPreviewUrlFirst)

    await userEvent.keyboard('{Enter}')
    expect(open).not.toHaveBeenCalled()
    // The menu stays open on the reason rather than closing on a refusal.
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('offers no content preview where the document has none to draw', async () => {
    render('staging')
    await item()
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Content preview' })).toBeNull()
  })

  it('does not open a second tab while one mint is in flight', async () => {
    // Held until the test lets it go, rather than for a fixed time: reopening
    // the menu takes longer than any short delay on a loaded machine.
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/preview-tokens', async () => {
        await held
        return HttpResponse.json(
          { token: 'qp_a.b', expiresAt: '2026-12-09T00:00:00.000Z', url: 'https://x.test/p' },
          { status: 201 },
        )
      }),
    )
    render('staging')
    await userEvent.click(await enabled())
    // The menu closed on the press; open it again while the mint is in flight.
    const again = await item()
    expect(again).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(again)
    expect(open).toHaveBeenCalledTimes(1)
    release()
  })
})
