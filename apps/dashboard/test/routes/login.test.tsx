import { describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

describe('/login', () => {
  it('signs in and lands on the project list', async () => {
    state.me = null
    const { router } = await renderRoute('/login')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('shows the API message as a banner when the credentials are wrong', async () => {
    state.me = null
    await renderRoute('/login')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password here')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByTestId('form-banner')).toHaveTextContent(
      'That email and password do not match.',
    )
    // The API says nothing about which of the two inputs was wrong, so neither
    // may be marked: an arrow pointing at the email is a guess with a red border.
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid')
    expect(screen.getByLabelText('Password')).not.toHaveAttribute('aria-invalid')
  })

  it('returns to the page the user was sent from', async () => {
    state.me = null
    const { router } = await renderRoute('/login?redirect=%2Fp%2Facme%2Fcontent')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content'))
  })

  it('validates the inputs before it calls the API', async () => {
    state.me = null
    await renderRoute('/login')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter your email address.')).toBeInTheDocument()
    expect(screen.getByText('Enter your password.')).toBeInTheDocument()
  })

  it('offers only the password form by default', async () => {
    state.me = null
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Continue with GitHub' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Create one' })).toBeInTheDocument()
  })

  it('adds a GitHub link carrying the redirect when the API says GitHub is on', async () => {
    state.me = null
    state.authOptions = { registration: 'open', github: true, google: false }
    await renderRoute('/login?redirect=%2Fp%2Facme%2Fcontent')
    const link = await screen.findByRole('link', { name: 'Continue with GitHub' })
    expect(link).toHaveAttribute('href', '/api/v1/auth/github?redirect=%2Fp%2Facme%2Fcontent')
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull()
  })

  it('adds both links, GitHub first, and no redirect when there is none', async () => {
    state.me = null
    state.authOptions = { registration: 'open', github: true, google: true }
    await renderRoute('/login')
    const links = await screen.findAllByRole('link', { name: /^Continue with/ })
    expect(links.map((l) => l.textContent)).toEqual([
      'Continue with GitHub',
      'Continue with Google',
    ])
    expect(links[1]).toHaveAttribute('href', '/api/v1/auth/google')
  })

  it('hides the sign-up link when registration is closed', async () => {
    state.me = null
    state.authOptions = { registration: 'closed', github: false, google: false }
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Create one' })).toBeNull())
  })

  it('still shows the password form when the options call fails', async () => {
    state.me = null
    server.use(http.get('/api/v1/auth/options', () => HttpResponse.error()))
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the divider only when a provider is on', async () => {
    state.me = null
    await renderRoute('/login')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByText('or with email')).toBeNull()

    cleanup()
    state.authOptions = { registration: 'open', github: true, google: false }
    await renderRoute('/login')
    expect(await screen.findByText('or with email')).toBeInTheDocument()
  })

  it('puts a refused provider sign-in above the provider buttons', async () => {
    state.me = null
    state.authOptions = { registration: 'open', github: true, google: false }
    await renderRoute('/login?error=oauth_denied&provider=github')
    const link = await screen.findByRole('link', { name: 'Continue with GitHub' })
    const alert = screen.getByRole('alert')
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(alert, link)).toBe(true)
    // And the providers above the password form, which the sentence is not about.
    expect(follows(link, screen.getByLabelText('Email'))).toBe(true)
  })

  it('says which version is running', async () => {
    state.me = null
    await renderRoute('/login')
    expect(await screen.findByText(/Quillet \d+\.\d+\.\d+ · Self-hosted/)).toBeInTheDocument()
  })

  it('reveals the password on request', async () => {
    state.me = null
    await renderRoute('/login')
    const password = await screen.findByLabelText('Password')
    await userEvent.type(password, 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(password).toHaveAttribute('type', 'text')
  })

  it('gives the two logos their own gradients', async () => {
    state.me = null
    await renderRoute('/login')
    await screen.findByRole('button', { name: 'Sign in' })
    // One of the two is always hidden with CSS, and a gradient inside a hidden
    // subtree paints nothing: a shared id would blank whichever tile is shown.
    const ids = [...document.querySelectorAll('linearGradient')].map((g) => g.id)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  it.each([
    ['oauth_denied', 'github', 'GitHub sign-in was cancelled.'],
    ['oauth_state', 'google', 'That sign-in link has expired. Try again.'],
    [
      'oauth_no_email',
      'google',
      'Your Google account has no verified email address, so it cannot be used here.',
    ],
    [
      'oauth_not_member',
      'github',
      'Your GitHub account is not in an organisation that is allowed to sign in here.',
    ],
    [
      'oauth_not_member',
      'google',
      'Your Google account is not in a domain that is allowed to sign in here.',
    ],
    [
      'oauth_no_account',
      'github',
      'There is no account here for your GitHub address, and registration is closed.',
    ],
    ['oauth_failed', 'github', 'GitHub sign-in did not complete. Try again in a moment.'],
    // A known code with nobody named: the sentence loses the name rather than
    // gaining the word "provider", which is not a word this dashboard says.
    [
      'oauth_no_email',
      undefined,
      'Your account has no verified email address, so it cannot be used here.',
    ],
    [
      'oauth_not_member',
      undefined,
      'Your account is not in an organisation that is allowed to sign in here.',
    ],
    [
      'oauth_no_account',
      undefined,
      'There is no account here for your address, and registration is closed.',
    ],
    ['something_else', undefined, 'Sign-in did not complete. Try again in a moment.'],
  ])('explains ?error=%s from %s', async (code, provider, sentence) => {
    state.me = null
    await renderRoute(`/login?error=${code}${provider ? `&provider=${provider}` : ''}`)
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence)
  })
})
