import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { WebsitePreviewButton } from '@/components/versions/website-preview-button'
import { copy } from '@/lib/copy'

const wide = window.matchMedia

/** A window with no room in the top bar for a sixth worded button. */
function narrowWindow() {
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes('max-width: 1024px'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia
}

/** A tab handle that records what was done to it. */
function fakeTab() {
  return { location: { replace: vi.fn() }, close: vi.fn(), opener: {} as unknown }
}

describe('WebsitePreviewButton', () => {
  let open: ReturnType<typeof vi.fn>

  beforeEach(() => {
    open = vi.fn(() => fakeTab())
    vi.stubGlobal('open', open)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.matchMedia = wide
  })

  const render = (env: string) =>
    renderWithProviders(
      <WebsitePreviewButton slug="acme" env={env} documentKey="landing/hero" locale="en-US" />,
    )

  /**
   * The button once the environment list has landed.
   *
   * It draws before the list does — the editor is on screen while the shell's
   * query is still in flight — and until an environment is *known* to have a
   * preview URL the button refuses the press. In the app the shell route has
   * already loaded the list by the time an editor renders; here the wait is
   * what stands in for that.
   */
  async function enabled() {
    // Re-queried inside the wait rather than held: the blocked button is wrapped
    // in a tooltip trigger and the enabled one is not, so React replaces the
    // element rather than changing its attribute.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Preview on website' })).not.toHaveAttribute(
        'aria-disabled',
      ),
    )
    return screen.getByRole('button', { name: 'Preview on website' })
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

  it('is disabled, and says why, when the environment has no preview URL', async () => {
    render('main') // the fixture's default environment: previewUrl null
    const button = await screen.findByRole('button', { name: 'Preview on website' })
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
    expect(button).toHaveAccessibleDescription(copy.setPreviewUrlFirst)

    await userEvent.click(button)
    expect(open).not.toHaveBeenCalled()
  })

  it('keeps its name when the window is too narrow to draw the words', async () => {
    narrowWindow()
    render('staging')
    // Still called what it is called: the words are `sr-only`, not removed, so
    // the button a screen reader and a test both look for is unchanged — and
    // out of flow, so the top bar stops pushing the shell sideways at 1024.
    const button = await enabled()
    const words = screen.getByText('Preview on website')
    expect(words).toHaveClass('sr-only')
    expect(button).toContainElement(words)
  })

  it('does not open a second tab while one mint is in flight', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/preview-tokens', async () => {
        await delay(50)
        return HttpResponse.json(
          { token: 'qp_a.b', expiresAt: '2026-12-09T00:00:00.000Z', url: 'https://x.test/p' },
          { status: 201 },
        )
      }),
    )
    render('staging')
    const button = await enabled()
    await userEvent.click(button)
    await userEvent.click(button)
    expect(open).toHaveBeenCalledTimes(1)
  })
})
