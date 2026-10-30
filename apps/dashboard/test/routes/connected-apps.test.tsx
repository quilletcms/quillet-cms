import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx, NOW } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/** jsdom has no clipboard; this stands in for it and shows what was copied. */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/** An app that connected by signing in: Claude, allowed to read and write. */
const CONNECTED: PersonalTokenView = fx.connectedToken

/**
 * A token minted on this page for a header-configured client, before scopes
 * existed: it may do everything its owner may, which the list says as All.
 */
const HAND_MINTED: PersonalTokenView = {
  ...fx.tokenView,
  id: 't10',
  tokenId: 'qt_lm_studio',
  name: 'LM Studio',
  app: 'LM Studio',
  scopes: null,
  clientId: null,
}

/**
 * The bodies the dashboard posts to mint a token, as they left the browser —
 * the double keeps what it answered with, not the lifetime it was asked for.
 */
function recordTokenPosts(): unknown[] {
  const bodies: unknown[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/v1/auth/tokens') {
      void request
        .clone()
        .json()
        .then((body: unknown) => bodies.push(body))
    }
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return bodies
}

async function openConnectDialog() {
  await renderRoute('/account/connected-apps')
  await userEvent.click(await screen.findByRole('button', { name: 'Connect an app' }))
  return screen.getByRole('dialog')
}

/**
 * The Account page's Connected apps section: the AI assistants that reach
 * Quillet's MCP server at `${origin}/mcp`, each holding a personal access
 * token of its own — given to it through the approval page when it connected
 * by URL, or minted here for a client configured with a header. The same
 * credential as the Tokens page mints for a terminal, listed apart by the
 * `app` it was minted for, so one connection can be cut off without touching
 * the others.
 */
describe('/account/connected-apps', () => {
  it('lists each connection with its scopes, and how it connected', async () => {
    state.tokens = [
      structuredClone(fx.tokenView),
      structuredClone(CONNECTED),
      structuredClone(HAND_MINTED),
    ]
    await renderRoute('/account/connected-apps')

    const region = await screen.findByRole('region', { name: 'Connected apps' })
    const table = await within(region).findByRole('table', { name: 'Connected apps' })
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    expect(headers).toEqual(['App', 'Scopes', 'Connected', 'Last used', 'Expires', 'Actions'])

    const row = within(region).getByRole('row', { name: /^Claude/ })
    expect(within(row).getByText('qt_claude_mac')).toBeInTheDocument()
    // Through the approval page: the token carries the client it was issued to.
    expect(within(row).getByText('connected by sign-in')).toBeInTheDocument()
    expect(within(row).getByText('Read')).toBeInTheDocument()
    expect(within(row).getByText('Write')).toBeInTheDocument()
    expect(within(row).queryByText('Publish')).toBeNull()
    // Connected, last used, expires — each a real instant, not only a phrase.
    for (const at of [CONNECTED.createdAt, CONNECTED.lastUsedAt!, CONNECTED.expiresAt!]) {
      expect(row.querySelector(`time[datetime="${at}"]`)).not.toBeNull()
    }
    expect(within(row).getByRole('button', { name: 'Revoke Claude' })).toBeVisible()

    // Minted here by hand, unscoped: everything its owner may do, and no sign-in.
    const minted = within(region).getByRole('row', { name: /LM Studio/ })
    expect(within(minted).getByText('All')).toBeInTheDocument()
    expect(within(minted).queryByText('connected by sign-in')).toBeNull()

    // The laptop's token is a terminal's, and stays on the Tokens page.
    expect(within(region).queryByRole('row', { name: /laptop/ })).toBeNull()
    expect(within(region).getByRole('button', { name: 'Connect an app' })).toBeInTheDocument()
  })

  it('keeps the connected apps off the Tokens page', async () => {
    state.tokens = [structuredClone(fx.tokenView), structuredClone(CONNECTED)]
    await renderRoute('/account/tokens')
    const tokens = await screen.findByRole('region', { name: 'Personal access tokens' })
    expect(await within(tokens).findByRole('row', { name: /laptop/ })).toBeInTheDocument()
    expect(within(tokens).queryByRole('row', { name: /Claude/ })).toBeNull()
  })

  it('shows the empty state when nothing is connected, with the one button', async () => {
    state.tokens = [structuredClone(fx.tokenView)]
    await renderRoute('/account/connected-apps')
    expect(await screen.findByRole('heading', { name: 'No connected apps yet' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Connect an app' })).toHaveLength(1)
  })

  // Below 640 px (dashboard redesign §3.6): the scopes and the dates are a
  // wide window's, and the name cell carries whether the connection is alive,
  // on one muted line.
  it('stacks a connection row on a phone', async () => {
    state.tokens = [structuredClone(CONNECTED)]
    await renderRoute('/account/connected-apps')
    const table = await screen.findByRole('table', { name: 'Connected apps' })
    const [row] = within(table).getAllByRole('row').slice(1)
    const [name, scopes, created, lastUsed, expires, actions] = within(row).getAllByRole('cell')
    for (const cell of [scopes, created, lastUsed, expires]) {
      expect(cell).toHaveClass('hidden', 'sm:table-cell')
    }
    const line = within(name).getByTestId('stacked')
    expect(line).toHaveClass('sm:hidden')
    expect(line).toHaveTextContent(/^used .+ · expires .+$/)
    expect(actions).not.toHaveClass('hidden')
  })

  it('shows the instance’s MCP URL to copy', async () => {
    const writeText = stubClipboard()
    state.tokens = []
    const dialog = await openConnectDialog()
    expect(within(dialog).getByRole('heading', { name: 'Connect an app' })).toBeInTheDocument()

    const byUrl = within(dialog).getByRole('region', { name: 'Connect by URL' })
    const url = within(byUrl).getByLabelText('MCP URL')
    expect(url).toHaveValue(`${window.location.origin}/mcp`)
    expect(url).toHaveAttribute('readonly')
    await userEvent.click(within(byUrl).getByRole('button', { name: 'Copy URL' }))
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/mcp`)

    // Where to paste it, one line per kind of client.
    const steps = within(byUrl)
      .getAllByRole('listitem')
      .map((step) => step.textContent)
    expect(steps).toEqual([
      'Claude Desktop or claude.ai: Settings › Connectors › Add custom connector, paste the URL, then sign in and approve when asked.',
      'ChatGPT: Settings › Connectors › Create, paste the URL, then sign in and approve when asked.',
      'Any other MCP client: add a remote server with this URL; it will open Quillet to sign in.',
    ])
  })

  it('mints a scoped token and shows the bearer with the snippets', async () => {
    const writeText = stubClipboard()
    const posts = recordTokenPosts()
    state.tokens = []
    const dialog = await openConnectDialog()

    const header = within(dialog).getByRole('region', {
      name: 'Or mint a token for a header-configured client',
    })
    await userEvent.type(within(header).getByLabelText('Name'), 'LM Studio')
    // Read is ticked from the start: the least a token can be allowed to do.
    expect(within(header).getByRole('checkbox', { name: 'Read' })).toBeChecked()
    expect(within(header).getByRole('checkbox', { name: 'Write' })).not.toBeChecked()
    expect(within(header).getByRole('checkbox', { name: 'Publish' })).not.toBeChecked()
    // Each box says what it allows, in the approval page's own sentences.
    expect(within(header).getByRole('checkbox', { name: 'Read' })).toHaveAccessibleDescription(
      'See projects, schemas, documents and files.',
    )
    expect(within(header).getByLabelText('Expires')).toHaveDisplayValue('90 days')
    await userEvent.click(within(header).getByRole('checkbox', { name: 'Write' }))
    await userEvent.click(within(header).getByRole('button', { name: 'Mint token' }))

    // The bearer value, whole: token id and secret joined by a dot.
    expect(await screen.findByDisplayValue('qt_freshly.qs_token_once')).toBeInTheDocument()
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      name: 'LM Studio',
      app: 'LM Studio',
      scopes: ['content:read', 'content:write'],
      expiresIn: '90d',
    })

    const claudeCode = within(dialog).getByRole('region', { name: 'Claude Code' })
    expect(claudeCode).toHaveTextContent(
      'claude mcp add --transport http quillet http://localhost:3000/mcp --header "Authorization: Bearer qt_freshly.qs_token_once"',
    )
    await userEvent.click(within(claudeCode).getByRole('button', { name: 'Copy command' }))
    expect(writeText).toHaveBeenLastCalledWith(
      `claude mcp add --transport http quillet ${window.location.origin}/mcp --header "Authorization: Bearer qt_freshly.qs_token_once"`,
    )

    const json = within(dialog).getByRole('region', { name: 'mcp.json (LM Studio and others)' })
    const block = json.querySelector('pre')!
    expect(block).toHaveAttribute('tabindex', '0')
    expect(block.textContent).toContain('"url": "http://localhost:3000/mcp"')
    expect(JSON.parse(block.textContent!)).toEqual({
      mcpServers: {
        quillet: {
          url: `${window.location.origin}/mcp`,
          headers: { Authorization: 'Bearer qt_freshly.qs_token_once' },
        },
      },
    })
    await userEvent.click(within(json).getByRole('button', { name: 'Copy JSON' }))
    expect(writeText).toHaveBeenLastCalledWith(block.textContent)

    // The only way out says what leaving means, and the row is there after.
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const region = screen.getByRole('region', { name: 'Connected apps' })
    const row = within(region).getByRole('row', { name: /LM Studio/ })
    expect(within(row).getByText('Read')).toBeInTheDocument()
    expect(within(row).getByText('Write')).toBeInTheDocument()
  })

  it('needs at least one scope', async () => {
    const posts = recordTokenPosts()
    state.tokens = []
    const dialog = await openConnectDialog()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'LM Studio')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Read' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mint token' }))

    await waitFor(() =>
      expect(within(dialog).getByRole('group', { name: 'Scopes' })).toHaveAccessibleDescription(
        'Tick at least one scope.',
      ),
    )
    expect(posts).toHaveLength(0)
    expect(state.tokens).toHaveLength(0)
  })

  it('asks for a name, without asking the server', async () => {
    state.tokens = []
    const dialog = await openConnectDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mint token' }))
    await waitFor(() =>
      // The help, and the refusal after it.
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
        /Name the app, so it can be recognised in this list later\./,
      ),
    )
    expect(state.tokens).toHaveLength(0)
  })

  it('no longer offers a fixed list of apps or environment variables', async () => {
    state.tokens = []
    const dialog = await openConnectDialog()
    expect(within(dialog).queryByRole('combobox', { name: 'App' })).toBeNull()
    expect(screen.queryByText(/QUILLET_MANAGEMENT_KEY/)).toBeNull()
    expect(screen.queryByText(/QUILLET_API_URL/)).toBeNull()
    expect(screen.queryByText(/not published yet/)).toBeNull()
  })

  it('revokes a connection after confirming which one, and keeps it listed as revoked', async () => {
    state.tokens = [structuredClone(CONNECTED)]
    await renderRoute('/account/connected-apps')
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke Claude' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Claude')
    expect(dialog).toHaveTextContent('qt_claude_mac')
    // What revoking means for the app: signed out at its very next request.
    expect(dialog).toHaveTextContent(/signed out/)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke token' }))
    await waitFor(() => expect(screen.getByText('Revoked')).toBeInTheDocument())
    expect(state.tokens[0].revokedAt).toBe(NOW)
    expect(screen.queryByRole('button', { name: 'Revoke Claude' })).toBeNull()
    // The second step is offered only once the first has been taken.
    expect(screen.getByRole('button', { name: 'Remove Claude' })).toBeInTheDocument()
  })

  it('removes a revoked connection after confirming, and offers nothing of the kind on a live one', async () => {
    state.tokens = [
      structuredClone(CONNECTED),
      {
        ...CONNECTED,
        id: 't11',
        tokenId: 'qt_old_chatgpt',
        name: 'Old ChatGPT',
        app: 'ChatGPT',
        revokedAt: NOW,
      },
    ]
    await renderRoute('/account/connected-apps')
    const live = await screen.findByRole('row', { name: /^Claude/ })
    expect(within(live).queryByRole('button', { name: /Remove/ })).toBeNull()

    const old = screen.getByRole('row', { name: /Old ChatGPT/ })
    expect(within(old).queryByRole('button', { name: /Revoke/ })).toBeNull()
    await userEvent.click(within(old).getByRole('button', { name: 'Remove Old ChatGPT' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Old ChatGPT')
    expect(dialog).toHaveTextContent('qt_old_chatgpt')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove token' }))

    await waitFor(() => expect(screen.queryByRole('row', { name: /Old ChatGPT/ })).toBeNull())
    expect(screen.getByRole('row', { name: /^Claude/ })).toBeInTheDocument()
    expect(state.tokens.map((token) => token.id)).toEqual(['t9'])
  })

  it('explains how an app connects: by URL, or with a minted token', async () => {
    await renderRoute('/account/connected-apps')
    const how = await screen.findByRole('region', { name: 'Connecting an app' })
    expect(how).toHaveTextContent(/URL/)
    expect(how).toHaveTextContent(/sign/)
    expect(how).toHaveTextContent(/token/)
    // Revoking is what signs an app out, and the page says so where the
    // instructions are, not only in the dialog that does it.
    expect(how).toHaveTextContent(/[Rr]evoke/)
    expect(how).not.toHaveTextContent(/not published/)
  })
})
