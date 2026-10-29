import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx, NOW } from '../msw/fixtures'
import { state } from '../msw/state'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/** jsdom has no clipboard; this stands in for it and shows what was copied. */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/** A token the Connected apps page minted: Claude Desktop, used and expiring. */
const CONNECTED: PersonalTokenView = {
  ...fx.tokenView,
  id: 't9',
  tokenId: 'qt_claude_mac',
  name: 'Claude on the MacBook',
  app: 'claude-desktop',
  createdAt: '2026-10-01T10:00:00.000Z',
  lastUsedAt: '2026-10-28T09:00:00.000Z',
  expiresAt: '2026-12-30T10:00:00.000Z',
}

/**
 * The Account page's Connected apps section: the AI assistants — Claude,
 * ChatGPT — that reach Quillet through an MCP server, each holding a personal
 * access token minted here for it. The same credential as the Tokens page
 * mints for a terminal, listed apart by the `app` it was minted for, so one
 * connection can be cut off without touching the others.
 */
describe('/account/connected-apps', () => {
  it('lists the connected apps, and not the terminal’s tokens', async () => {
    state.tokens = [structuredClone(fx.tokenView), structuredClone(CONNECTED)]
    await renderRoute('/account/connected-apps')

    const region = await screen.findByRole('region', { name: 'Connected apps' })
    const row = await within(region).findByRole('row', { name: /Claude on the MacBook/ })
    // Which app, as a recognisable label beside the name the person gave it.
    expect(within(row).getByText('Claude Desktop')).toBeInTheDocument()
    expect(within(row).getByText('qt_claude_mac')).toBeInTheDocument()
    // Connected, last used, expires — each a real instant, not only a phrase.
    for (const at of [CONNECTED.createdAt, CONNECTED.lastUsedAt!, CONNECTED.expiresAt!]) {
      expect(row.querySelector(`time[datetime="${at}"]`)).not.toBeNull()
    }
    expect(within(row).getByRole('button', { name: 'Revoke Claude on the MacBook' })).toBeVisible()
    // The laptop's token is a terminal's, and stays on the Tokens page.
    expect(within(region).queryByRole('row', { name: /laptop/ })).toBeNull()
    expect(within(region).getByRole('button', { name: 'Connect an app' })).toBeInTheDocument()
  })

  it('keeps the connected apps off the Tokens page', async () => {
    state.tokens = [structuredClone(fx.tokenView), structuredClone(CONNECTED)]
    await renderRoute('/account/tokens')
    const tokens = await screen.findByRole('region', { name: 'Personal access tokens' })
    expect(await within(tokens).findByRole('row', { name: /laptop/ })).toBeInTheDocument()
    expect(within(tokens).queryByRole('row', { name: /Claude on the MacBook/ })).toBeNull()
  })

  it('shows the empty state when nothing is connected, with the one button', async () => {
    state.tokens = [structuredClone(fx.tokenView)]
    await renderRoute('/account/connected-apps')
    expect(await screen.findByRole('heading', { name: 'No connected apps yet' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Connect an app' })).toHaveLength(1)
  })

  it('connects an app: names the token for it, shows the secret once, and the set-up to paste', async () => {
    const writeText = stubClipboard()
    state.tokens = []
    await renderRoute('/account/connected-apps')
    await userEvent.click(await screen.findByRole('button', { name: 'Connect an app' }))

    const dialog = screen.getByRole('dialog')
    const app = within(dialog).getByLabelText('App')
    // Claude Desktop first, and the name follows the app until it is edited.
    expect(app).toHaveDisplayValue('Claude Desktop')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Claude Desktop')
    await userEvent.selectOptions(app, 'claude-code')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Claude Code')
    // Ninety days by default, as for any token: a connection that is forgotten
    // should stop mattering on its own.
    expect(within(dialog).getByLabelText('Expires')).toHaveDisplayValue('90 days')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))

    expect(await screen.findByDisplayValue('qs_token_once')).toBeInTheDocument()
    expect(state.tokens[0]).toMatchObject({ name: 'Claude Code', app: 'claude-code' })
    expect(state.tokens[0].expiresAt).toEqual(expect.any(String))

    // The set-up for the app that was chosen: the two variables the MCP server
    // reads, with the API this dashboard is served from and the whole credential.
    const setup = within(dialog).getByRole('region', { name: 'Set up Claude Code' })
    expect(setup).toHaveTextContent(`QUILLET_API_URL=${window.location.origin}`)
    expect(setup).toHaveTextContent('QUILLET_MANAGEMENT_KEY=qt_freshly:qs_token_once')
    expect(setup).toHaveTextContent(/claude mcp add/)
    await userEvent.click(within(setup).getByRole('button', { name: 'Copy set-up' }))
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining('QUILLET_MANAGEMENT_KEY=qt_freshly:qs_token_once'),
    )

    // The only way out says what leaving means, and the row is there after.
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const region = screen.getByRole('region', { name: 'Connected apps' })
    expect(within(region).getByRole('row', { name: /Claude Code/ })).toBeInTheDocument()
  })

  it('asks for a name when Other is chosen and none is typed, without asking the server', async () => {
    state.tokens = []
    await renderRoute('/account/connected-apps')
    await userEvent.click(await screen.findByRole('button', { name: 'Connect an app' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('App'), 'other')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(/Name the app/),
    )
    expect(state.tokens).toHaveLength(0)
  })

  it('keeps a name that was edited when the app changes', async () => {
    state.tokens = []
    await renderRoute('/account/connected-apps')
    await userEvent.click(await screen.findByRole('button', { name: 'Connect an app' }))
    const dialog = screen.getByRole('dialog')
    const name = within(dialog).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Claude at work')
    await userEvent.selectOptions(within(dialog).getByLabelText('App'), 'chatgpt')
    expect(name).toHaveValue('Claude at work')
  })

  it('revokes a connection after confirming which one, and keeps it listed as revoked', async () => {
    state.tokens = [structuredClone(CONNECTED)]
    await renderRoute('/account/connected-apps')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Revoke Claude on the MacBook' }),
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Claude on the MacBook')
    expect(dialog).toHaveTextContent('qt_claude_mac')
    // What revoking means for the app: signed out at its very next request.
    expect(dialog).toHaveTextContent(/signed out/)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke token' }))
    await waitFor(() => expect(screen.getByText('Revoked')).toBeInTheDocument())
    expect(state.tokens[0].revokedAt).toBe(NOW)
    expect(screen.queryByRole('button', { name: 'Revoke Claude on the MacBook' })).toBeNull()
    // The second step is offered only once the first has been taken.
    expect(screen.getByRole('button', { name: 'Remove Claude on the MacBook' })).toBeInTheDocument()
  })

  it('removes a revoked connection after confirming, and offers nothing of the kind on a live one', async () => {
    state.tokens = [
      structuredClone(CONNECTED),
      {
        ...CONNECTED,
        id: 't10',
        tokenId: 'qt_old_chatgpt',
        name: 'Old ChatGPT',
        app: 'chatgpt',
        revokedAt: NOW,
      },
    ]
    await renderRoute('/account/connected-apps')
    const live = await screen.findByRole('row', { name: /Claude on the MacBook/ })
    expect(within(live).queryByRole('button', { name: /Remove/ })).toBeNull()

    const old = screen.getByRole('row', { name: /Old ChatGPT/ })
    expect(within(old).queryByRole('button', { name: /Revoke/ })).toBeNull()
    expect(within(old).getByText('ChatGPT')).toBeInTheDocument()
    await userEvent.click(within(old).getByRole('button', { name: 'Remove Old ChatGPT' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Old ChatGPT')
    expect(dialog).toHaveTextContent('qt_old_chatgpt')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove token' }))

    await waitFor(() => expect(screen.queryByRole('row', { name: /Old ChatGPT/ })).toBeNull())
    expect(screen.getByRole('row', { name: /Claude on the MacBook/ })).toBeInTheDocument()
    expect(state.tokens.map((token) => token.id)).toEqual(['t9'])
  })

  it('explains how an app connects, naming each app and the credential it takes', async () => {
    await renderRoute('/account/connected-apps')
    const how = await screen.findByRole('region', { name: 'Connecting an app' })
    expect(how).toHaveTextContent(/MCP/)
    for (const app of ['Claude Desktop', 'Claude Code', 'ChatGPT']) {
      expect(within(how).getByText(app, { exact: false })).toBeInTheDocument()
    }
    expect(how).toHaveTextContent('QUILLET_API_URL')
    expect(how).toHaveTextContent('QUILLET_MANAGEMENT_KEY')
    // Revoking is what signs an app out, and the page says so where the
    // instructions are, not only in the dialog that does it.
    expect(how).toHaveTextContent(/[Rr]evoke/)
  })
})
