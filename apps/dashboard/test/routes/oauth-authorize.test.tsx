import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/**
 * An authorization request as an MCP client opens it: Claude, asking to read
 * and write, with PKCE and the resource it wants a token for. Each value as a
 * client would write it, encoded once.
 */
const REQUEST = {
  client_id: 'qc_1',
  redirect_uri: 'https://claude.ai/cb',
  response_type: 'code',
  state: 'xyz',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  code_challenge_method: 'S256',
  scope: 'read write',
  resource: 'http://localhost:3000/mcp',
}

/** The approval page's address for a request, `REQUEST` with whatever a test changes. */
function authorizeUrl(overrides: Partial<Record<keyof typeof REQUEST, string | null>> = {}) {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries({ ...REQUEST, ...overrides })) {
    if (value !== null) query.set(name, value)
  }
  return `/oauth/authorize?${query.toString()}`
}

/**
 * Leaving for the client is a real navigation — another origin, so not the
 * router's to make — and jsdom cannot perform one: `location.assign` is not
 * even redefinable on its own `Location`. So the whole `location` is replaced
 * by a copy whose `assign` only records where the page tried to go; everything
 * else on it (the origin the API client reads) is what jsdom had.
 */
let assign: ReturnType<typeof vi.fn<(url: string) => void>>

beforeEach(() => {
  assign = vi.fn<(url: string) => void>()
  vi.stubGlobal('location', { ...window.location, assign })
})

afterEach(() => vi.unstubAllGlobals())

/** The three scope boxes, by the names the page gives them. */
function scopeBoxes() {
  return {
    read: screen.getByRole('checkbox', { name: 'Read' }),
    write: screen.getByRole('checkbox', { name: 'Write' }),
    publish: screen.getByRole('checkbox', { name: 'Publish' }),
  }
}

/**
 * The page an MCP client (Claude, ChatGPT, …) opens in a browser to be given
 * a token (design §5.3, §7.1): who is asking, where the answer goes, as whom,
 * and with what — and nothing at all when the request does not check out.
 */
describe('/oauth/authorize', () => {
  it('sends a signed-out visitor to sign in and back', async () => {
    state.me = null
    const { router } = await renderRoute(authorizeUrl())
    expect(router.state.location.pathname).toBe('/login')
    const { redirect } = router.state.location.search as { redirect: string }
    expect(redirect).toContain('/oauth/authorize?client_id=qc_1')

    // The whole request survives the round trip: signing in lands on the
    // approval page for the same client, state and all.
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: copy.signIn }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/oauth/authorize'))
    expect(await screen.findByRole('heading', { name: 'Connect Claude' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.deny }))
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied&state=xyz')
  })

  it('shows the app, where it returns to, and the requested scopes ticked', async () => {
    await renderRoute(authorizeUrl())
    expect(await screen.findByRole('heading', { name: 'Connect Claude' })).toBeInTheDocument()
    // The redirect host is the line that says where the code goes, which is
    // what a look-alike app cannot fake.
    expect(screen.getByText('claude.ai')).toBeInTheDocument()
    expect(screen.getByText(/It will be sent back to/)).toHaveTextContent(
      'It will be sent back to claude.ai.',
    )
    expect(screen.getByText(/Acting as/)).toHaveTextContent('Acting as Igor (igor@example.com)')

    const { read, write, publish } = scopeBoxes()
    expect(read).toBeChecked()
    expect(write).toBeChecked()
    expect(publish).not.toBeChecked()
    // Each box says what it allows, as its description.
    expect(read).toHaveAccessibleDescription(copy.approveApp.scopes.read.help)
    expect(write).toHaveAccessibleDescription(copy.approveApp.scopes.write.help)
    expect(publish).toHaveAccessibleDescription(copy.approveApp.scopes.publish.help)

    const expires = screen.getByRole('combobox', { name: 'Expires' })
    expect(expires).toHaveValue('90d')
    expect(
      within(expires)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['30 days', '90 days', '365 days'])
  })

  it('ticks Read alone when the request names no scope', async () => {
    await renderRoute(authorizeUrl({ scope: null }))
    await screen.findByRole('heading', { name: 'Connect Claude' })
    const { read, write, publish } = scopeBoxes()
    expect(read).toBeChecked()
    expect(write).not.toBeChecked()
    expect(publish).not.toBeChecked()
  })

  it('posts only the scopes left ticked and follows the redirect', async () => {
    await renderRoute(authorizeUrl())
    await screen.findByRole('heading', { name: 'Connect Claude' })
    await userEvent.click(scopeBoxes().write)
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.approve }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith(fx.redirectTo))
    expect(state.oauthApprovals).toEqual([{ ...REQUEST, scopes: ['read'], expiresIn: '90d' }])
  })

  it('sends the lifetime chosen', async () => {
    await renderRoute(authorizeUrl())
    await screen.findByRole('heading', { name: 'Connect Claude' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Expires' }), '30 days')
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.approve }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith(fx.redirectTo))
    expect(state.oauthApprovals[0]).toMatchObject({ scopes: ['read', 'write'], expiresIn: '30d' })
  })

  it('denies without calling the api', async () => {
    await renderRoute(authorizeUrl())
    await screen.findByRole('heading', { name: 'Connect Claude' })
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.deny }))

    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied&state=xyz')
    expect(state.oauthApprovals).toEqual([])
  })

  // The callback is the client's own address, query and all: the refusal is
  // added to what is there, and a request that sent no state gets none back.
  it('denies onto a callback that already has a query, and without a state it was not sent', async () => {
    await renderRoute(authorizeUrl({ redirect_uri: 'https://claude.ai/cb?team=7', state: null }))
    await screen.findByRole('heading', { name: 'Connect Claude' })
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.deny }))

    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?team=7&error=access_denied')
  })

  // The router reads a search value that looks like JSON as JSON — `12345` as
  // a number, `1e3` as a thousand. A client's `state` is opaque and has to go
  // back exactly as it came, so the page must not take it from there.
  it('hands back a state that looks like a number exactly as it came', async () => {
    const { router } = await renderRoute(authorizeUrl({ state: '1e3' }))
    await screen.findByRole('heading', { name: 'Connect Claude' })
    // The address is left as it came, rather than rewritten to the router's
    // reading of it: that is where the page reads the request from.
    expect(router.history.location.search).toContain('state=1e3')
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.deny }))
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied&state=1e3')
  })

  it('posts a state that looks like a number exactly as it came', async () => {
    await renderRoute(authorizeUrl({ state: '12345678901234567890' }))
    await screen.findByRole('heading', { name: 'Connect Claude' })
    await userEvent.click(screen.getByRole('button', { name: copy.approveApp.approve }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith(fx.redirectTo))
    expect(state.oauthApprovals[0]).toMatchObject({ state: '12345678901234567890' })
  })

  it('shows a bad request instead of redirecting', async () => {
    state.oauthRequestProblem = {
      redirect_uri: 'This redirect address is not registered for the app.',
    }
    await renderRoute(authorizeUrl())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This redirect address is not registered for the app.',
    )
    expect(screen.queryByRole('button', { name: copy.approveApp.approve })).toBeNull()
    expect(screen.queryByRole('button', { name: copy.approveApp.deny })).toBeNull()
    expect(assign).not.toHaveBeenCalled()
  })

  it('keeps Approve off until a scope is ticked', async () => {
    await renderRoute(authorizeUrl())
    await screen.findByRole('heading', { name: 'Connect Claude' })
    const approve = screen.getByRole('button', { name: copy.approveApp.approve })
    const { read, write, publish } = scopeBoxes()

    await userEvent.click(read)
    await userEvent.click(write)
    expect(approve).toBeDisabled()

    await userEvent.click(publish)
    expect(approve).toBeEnabled()
  })

  // The name is whatever the client registered with: attacker-chosen, so it
  // is text on this page and never markup.
  it('renders the app’s name as text', async () => {
    const name = '<img src=x onerror="alert(1)">Claude'
    server.use(
      http.get('/api/v1/oauth/authorize', () =>
        HttpResponse.json({ ...fx.authorizeRequest, client: { name, redirectHost: 'claude.ai' } }),
      ),
    )
    await renderRoute(authorizeUrl())
    expect(await screen.findByRole('heading', { name: `Connect ${name}` })).toBeInTheDocument()
    expect(document.querySelector('img[src="x"]')).toBeNull()
  })
})
