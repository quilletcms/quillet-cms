import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { PASSWORD } from '../msw/handlers'
import { server } from '../msw/server'
import { fx, NOW } from '../msw/fixtures'
import { state } from '../msw/state'
import { windowWidth } from '../window-width'
import { copy } from '@/lib/copy'

/**
 * jsdom has no clipboard at all — `navigator.clipboard` is simply absent — so
 * the Copy button would throw rather than copy. This stands in for the browser
 * API, and is also how the test sees what was put on the clipboard.
 */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

describe('/account/tokens', () => {
  it('names the page and who is signed in, under the shared header', async () => {
    await renderRoute('/account/tokens')
    expect(screen.getByRole('heading', { level: 1, name: copy.account })).toBeInTheDocument()
    expect(screen.getByText(`Signed in as ${fx.user.email}.`)).toBeInTheDocument()
    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('link', { name: 'All projects' })).toHaveAttribute('href', '/')
    expect(header.getByRole('button', { name: 'Account menu' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'content')
  })

  it('signs out from the account menu', async () => {
    const { router } = await renderRoute('/account/tokens')
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('lists the tokens, and says what one can do before any is minted', async () => {
    await renderRoute('/account/tokens')

    const row = await screen.findByRole('row', { name: /laptop/ })
    expect(within(row).getByText(fx.tokenView.tokenId)).toBeInTheDocument()
    // Never used and never expiring, which is what the seeded token is.
    expect(within(row).getAllByText('Never')).toHaveLength(2)
    // The warning is above the list rather than inside the form: a token is
    // everything its owner may do, and that has to be read before minting.
    // A settings row: the explanation beside the list, both in one region
    // named by the row's heading.
    const tokens = screen.getByRole('region', { name: 'Personal access tokens' })
    expect(within(tokens).getByText(/every right you hold in every project/)).toBeInTheDocument()
    expect(within(tokens).getByRole('table')).toBeInTheDocument()
    expect(within(tokens).getByRole('button', { name: 'New token' })).toBeInTheDocument()
  })

  it('shows the empty state when there are none, and mints from it', async () => {
    state.tokens = []
    await renderRoute('/account/tokens')
    expect(await screen.findByRole('heading', { name: 'No tokens yet' })).toBeInTheDocument()
    // The one New token, in the middle of the empty card.
    expect(screen.getAllByRole('button', { name: 'New token' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'New token' }))
    await userEvent.type(within(screen.getByRole('dialog')).getByLabelText('Name'), 'laptop')
    await userEvent.click(screen.getByRole('button', { name: 'Create token' }))
    expect(await screen.findByDisplayValue('qs_token_once')).toBeInTheDocument()
    expect(state.tokens).toHaveLength(1)

    // The empty card has gone by now, and with it the button that opened the
    // dialog: closing it hands focus to the New token above the table instead
    // of dropping it on the page.
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const tokens = screen.getByRole('region', { name: 'Personal access tokens' })
    expect(within(tokens).getByRole('table')).toBeInTheDocument()
    await waitFor(() =>
      expect(within(tokens).getByRole('button', { name: 'New token' })).toHaveFocus(),
    )
  })

  // Below 640 px (dashboard redesign §3.6): the date columns are a wide
  // window's, and the name cell carries the two that say whether a token is
  // alive, on one muted line.
  it('stacks a token row on a phone', async () => {
    await renderRoute('/account/tokens')
    const table = await screen.findByRole('table', { name: 'Personal access tokens' })
    const [row] = within(table).getAllByRole('row').slice(1)
    const [name, created, lastUsed, expires, actions] = within(row).getAllByRole('cell')
    for (const cell of [created, lastUsed, expires]) {
      expect(cell).toHaveClass('hidden', 'sm:table-cell')
    }
    const line = within(name).getByTestId('stacked')
    expect(line).toHaveClass('sm:hidden')
    // The seeded token, never used and never expiring.
    expect(line).toHaveTextContent(/^never used · never expires$/)
    // Created stays a wide window's.
    expect(line).not.toHaveTextContent(created.textContent!)
    expect(actions).not.toHaveClass('hidden')
    expect(within(actions).getByRole('button', { name: 'Revoke laptop' })).toHaveClass(
      'text-destructive',
    )
  })

  it('mints a token and shows the secret once, with the sentence and a copy button', async () => {
    const writeText = stubClipboard()
    await renderRoute('/account/tokens')
    await userEvent.click(await screen.findByRole('button', { name: 'New token' }))

    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'CI for docs-site')
    // Ninety days by default: a token that is forgotten should stop mattering.
    expect(within(dialog).getByLabelText('Expires')).toHaveDisplayValue('90 days')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create token' }))

    expect(await screen.findByDisplayValue('qs_token_once')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(copy.tokenShownOnce)
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('qs_token_once')

    expect(state.tokens[0]).toMatchObject({ name: 'CI for docs-site' })
    expect(state.tokens[0].expiresAt).toEqual(expect.any(String))
  })

  it('will not let the secret go until it has been acknowledged', async () => {
    await renderRoute('/account/tokens')
    await userEvent.click(await screen.findByRole('button', { name: 'New token' }))
    await userEvent.type(screen.getByLabelText('Name'), 'laptop')
    await userEvent.click(screen.getByRole('button', { name: 'Create token' }))
    await screen.findByDisplayValue('qs_token_once')

    // No X, and Escape is ignored: the secret exists nowhere else, and a stray
    // keystroke must not be the reason somebody loses it.
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByDisplayValue('qs_token_once')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // And it is gone for good: opening the dialog again starts from an empty
    // form, not from the secret it showed last time.
    await userEvent.click(screen.getByRole('button', { name: 'New token' }))
    expect(await screen.findByLabelText('Name')).toHaveValue('')
    expect(screen.queryByDisplayValue('qs_token_once')).toBeNull()
  })

  it('will not mint a nameless token, without asking the server', async () => {
    await renderRoute('/account/tokens')
    await userEvent.click(await screen.findByRole('button', { name: 'New token' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create token' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(/Name the token/),
    )
    expect(state.tokens).toHaveLength(1)
  })

  it('revokes a token after confirming which one, and keeps the row', async () => {
    await renderRoute('/account/tokens')
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke laptop' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('laptop')
    expect(dialog).toHaveTextContent(fx.tokenView.tokenId)

    await userEvent.click(screen.getByRole('button', { name: 'Revoke token' }))
    // The row stays, badged: "this existed and stopped working then" is what
    // somebody auditing a leak came here to read.
    await waitFor(() => expect(screen.getByText('Revoked')).toBeInTheDocument())
    expect(state.tokens[0].revokedAt).toBe(NOW)
    expect(screen.queryByRole('button', { name: 'Revoke laptop' })).toBeNull()
  })

  it('keeps a failed revocation in the dialog that asked for it', async () => {
    server.use(
      http.delete('/api/v1/auth/tokens/:id', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The token store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/account/tokens')
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke laptop' }))
    await userEvent.click(screen.getByRole('button', { name: 'Revoke token' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The token store is unreachable.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('says what went wrong when the list cannot be loaded', async () => {
    server.use(
      http.get('/api/v1/auth/tokens', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The token store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/account/tokens')
    expect(await screen.findByRole('alert')).toHaveTextContent('The token store is unreachable.')
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })
})

describe('/account/password › changing the password', () => {
  const NEXT = 'a different long passphrase'

  /** The three fields, found inside the row so a token's inputs cannot be mistaken for them. */
  async function fields() {
    const row = await screen.findByRole('region', { name: 'Password' })
    return {
      row,
      current: within(row).getByLabelText('Current password'),
      next: within(row).getByLabelText('New password'),
      confirm: within(row).getByLabelText('Confirm new password'),
      submit: within(row).getByRole('button', { name: 'Change password' }),
    }
  }

  it('changes it, says so, and clears the form', async () => {
    await renderRoute('/account/password')
    const { row, current, next, confirm, submit } = await fields()

    await userEvent.type(current, PASSWORD)
    await userEvent.type(next, NEXT)
    await userEvent.type(confirm, NEXT)
    await userEvent.click(submit)

    // Politely announced rather than as an alert: it reports the button
    // pressed a moment ago, where the answer appears.
    expect(await within(row).findByRole('status')).toHaveTextContent(
      'Your password has been changed.',
    )
    expect(state.password).toBe(NEXT)
    // Nothing typed stays on the screen afterwards: the fields are a
    // credential, and the form is finished with them.
    expect(current).toHaveValue('')
    expect(next).toHaveValue('')
    expect(confirm).toHaveValue('')
  })

  it('puts a wrong current password under the field it was typed into', async () => {
    await renderRoute('/account/password')
    const { current, next, confirm, submit } = await fields()

    await userEvent.type(current, 'not the one, but long enough')
    await userEvent.type(next, NEXT)
    await userEvent.type(confirm, NEXT)
    await userEvent.click(submit)

    await waitFor(() =>
      expect(current).toHaveAccessibleDescription('That is not your current password.'),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(state.password).toBe(PASSWORD)
    // What was typed into the other two is kept: only the one field was wrong.
    expect(next).toHaveValue(NEXT)
  })

  it('catches a confirmation that does not match, and a short password, without asking the server', async () => {
    await renderRoute('/account/password')
    const { current, next, confirm, submit } = await fields()

    await userEvent.type(current, PASSWORD)
    await userEvent.type(next, 'short')
    await userEvent.type(confirm, 'shorter')
    await userEvent.click(submit)

    await waitFor(() => expect(next).toHaveAccessibleDescription(/Use at least 12 characters\./))
    expect(confirm).toHaveAccessibleDescription('The two passwords do not match.')
    expect(state.password).toBe(PASSWORD)
  })

  it('asks for the current password before asking the server', async () => {
    await renderRoute('/account/password')
    const { current, next, confirm, submit } = await fields()

    await userEvent.type(next, NEXT)
    await userEvent.type(confirm, NEXT)
    await userEvent.click(submit)

    await waitFor(() => expect(current).toHaveAccessibleDescription('Enter your current password.'))
    expect(state.password).toBe(PASSWORD)
  })

  it('shows what the server refused above the form', async () => {
    const sentence = 'The password store is unreachable.'
    server.use(
      http.post('/api/v1/auth/password', () =>
        HttpResponse.json({ error: 'internal', message: sentence }, { status: 500 }),
      ),
    )
    await renderRoute('/account/password')
    const { current, next, confirm, submit } = await fields()

    await userEvent.type(current, PASSWORD)
    await userEvent.type(next, NEXT)
    await userEvent.type(confirm, NEXT)
    await userEvent.click(submit)

    expect(await screen.findByTestId('form-banner')).toHaveTextContent(sentence)
  })
})

/**
 * An account a GitHub or Google sign-in created has no password (`hasPassword`
 * is false on `auth/me`), so the row offers to set one — with no current
 * password to ask for — and from then on is the row that changes it.
 */
describe('/account/password › setting a first password', () => {
  const NEXT = 'a different long passphrase'

  async function fields() {
    const row = await screen.findByRole('region', { name: 'Set a password' })
    return {
      row,
      next: within(row).getByLabelText('New password'),
      confirm: within(row).getByLabelText('Confirm new password'),
      submit: within(row).getByRole('button', { name: 'Set password' }),
    }
  }

  it('offers to set one, says why, and asks for no current password', async () => {
    state.hasPassword = false
    await renderRoute('/account/password')
    const { row } = await fields()
    expect(within(row).getByText(/signs in with GitHub or Google/)).toBeInTheDocument()
    expect(within(row).getByText(/sign in with your email and password/)).toBeInTheDocument()
    expect(within(row).queryByLabelText('Current password')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Password' })).toBeNull()
  })

  it('sets it, says so, and becomes the row that changes it without a reload', async () => {
    state.hasPassword = false
    await renderRoute('/account/password')
    const { row, next, confirm, submit } = await fields()

    await userEvent.type(next, NEXT)
    await userEvent.type(confirm, NEXT)
    await userEvent.click(submit)

    expect(await screen.findByRole('status')).toHaveTextContent('Your password has been set.')
    expect(state.password).toBe(NEXT)
    expect(state.hasPassword).toBe(true)
    // The session now says the account has a password, so the row asks for
    // the current one from here on — under the status that says it was set.
    const changing = await screen.findByRole('region', { name: 'Password' })
    expect(within(changing).getByLabelText('Current password')).toBeInTheDocument()
    expect(within(changing).getByRole('button', { name: 'Change password' })).toBeInTheDocument()
    expect(row).not.toBeInTheDocument()
  })

  it('catches a short password and a mismatch without asking the server', async () => {
    state.hasPassword = false
    await renderRoute('/account/password')
    const { next, confirm, submit } = await fields()

    await userEvent.type(next, 'short')
    await userEvent.type(confirm, 'shorter')
    await userEvent.click(submit)

    await waitFor(() => expect(next).toHaveAccessibleDescription(/Use at least 12 characters\./))
    expect(confirm).toHaveAccessibleDescription('The two passwords do not match.')
    expect(state.hasPassword).toBe(false)
    expect(state.password).toBe(PASSWORD)
  })
})

describe('finding the Account page', () => {
  it('is linked beside Sign out in the projects page’s account menu', async () => {
    await renderRoute('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: copy.account })).toHaveAttribute(
      'href',
      '/account',
    )
    expect(within(menu).getByRole('menuitem', { name: copy.signOut })).toBeInTheDocument()
  })

  it('is linked beside Sign out in the project header’s account menu', async () => {
    await renderRoute('/p/acme/content')
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: copy.account })).toHaveAttribute(
      'href',
      '/account',
    )
    expect(within(menu).getByRole('menuitem', { name: copy.signOut })).toBeInTheDocument()
  })

  it('is what the Keys page points a person at', async () => {
    await renderRoute('/p/acme/settings/keys')
    // In the page header's explanation, after the sentence saying what a key is.
    expect(await screen.findByText(copy.tokensAreForPeople, { exact: false })).toBeInTheDocument()
  })
})

/**
 * The sections of the Account page, in a panel beside it the way a project's
 * settings sections are (dashboard redesign §3.3, §5.7): one entry per
 * section, each at its own address, so more can be added without the page
 * growing into one long scroll.
 */
describe('the account sections', () => {
  const panel = () => screen.getByRole('complementary', { name: 'Account' })
  const sections = () => screen.findByRole('navigation', { name: 'Account sections' })
  const names = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent)

  it('are Tokens, Connected apps and Password, in a panel titled Account beside the page', async () => {
    await renderRoute('/account/tokens')
    const nav = await sections()
    expect(panel()).toContainElement(nav)
    // The title row is the first thing in the panel, above the list.
    expect(panel().firstElementChild).toHaveTextContent(/^Account$/)
    // Beside the page, not inside it.
    expect(screen.getByRole('main')).not.toContainElement(panel())
    expect(names(nav)).toEqual(['Tokens', 'Connected apps', 'Password'])
    expect(within(nav).getByRole('link', { name: 'Tokens' })).toHaveAttribute(
      'href',
      '/account/tokens',
    )
    expect(within(nav).getByRole('link', { name: 'Connected apps' })).toHaveAttribute(
      'href',
      '/account/connected-apps',
    )
    expect(within(nav).getByRole('link', { name: 'Password' })).toHaveAttribute(
      'href',
      '/account/password',
    )
  })

  it('start at Tokens from /account, which the account menu still links to', async () => {
    const { router } = await renderRoute('/account')
    expect(router.state.location.pathname).toBe('/account/tokens')
    expect(
      await screen.findByRole('region', { name: 'Personal access tokens' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Password' })).toBeNull()
  })

  it('mark the one being looked at, and only that one', async () => {
    await renderRoute('/account/password')
    const nav = await sections()
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual(['Password'])
    expect(screen.getByRole('region', { name: 'Password' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Personal access tokens' })).toBeNull()
  })

  it('share the page header, which says who is signed in on every one', async () => {
    await renderRoute('/account/password')
    expect(screen.getByRole('heading', { level: 1, name: copy.account })).toBeInTheDocument()
    expect(screen.getByText(`Signed in as ${fx.user.email}.`)).toBeInTheDocument()
  })

  it('lead from one to the other', async () => {
    const { router } = await renderRoute('/account/tokens')
    await userEvent.click(within(await sections()).getByRole('link', { name: 'Password' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/password'))
    expect(await screen.findByRole('region', { name: 'Password' })).toBeInTheDocument()
  })

  // Below 1024 px (dashboard redesign §3.6): the panel folds behind a button
  // and opens as a sheet, which closes once a section has been chosen.
  it('fold behind "Show Account" in a narrow window, and close on the way to another section', async () => {
    windowWidth(800)
    const { router } = await renderRoute('/account/tokens')
    const show = await screen.findByRole('button', { name: 'Show Account' })
    expect(screen.queryByRole('complementary', { name: 'Account' })).toBeNull()

    await userEvent.click(show)
    const sheet = await screen.findByRole('dialog', { name: 'Account' })
    const nav = within(sheet).getByRole('navigation', { name: 'Account sections' })
    await userEvent.click(within(nav).getByRole('link', { name: 'Password' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/account/password'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Account' })).toBeNull())
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  // On a phone the list takes no width from the page at all: it is in the
  // sheet, and the row under the header stacks its explanation over the card
  // (`SettingsRow`), which is the full width of the page less its gutters.
  it('leave a phone the whole width for the Password form', async () => {
    windowWidth(375)
    await renderRoute('/account/password')
    await screen.findByRole('button', { name: 'Show Account' })
    expect(screen.queryByRole('complementary', { name: 'Account' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Account sections' })).toBeNull()

    const row = screen.getByRole('region', { name: 'Password' })
    expect(row).toHaveClass('grid-cols-1', 'md:grid-cols-[220px_minmax(0,1fr)]')
    expect(screen.getByRole('main')).toHaveClass('px-4', 'sm:p-8')
    for (const label of ['Current password', 'New password', 'Confirm new password']) {
      expect(within(row).getByLabelText(label)).toBeInTheDocument()
    }
    expect(within(row).getByRole('button', { name: 'Change password' })).toBeInTheDocument()
  })
})
