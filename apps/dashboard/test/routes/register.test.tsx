import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

const fill = async (values: { name: string; email: string; password: string }) => {
  await userEvent.type(screen.getByLabelText('Name'), values.name)
  await userEvent.type(screen.getByLabelText('Email'), values.email)
  await userEvent.type(screen.getByLabelText('Password'), values.password)
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
}

describe('/register', () => {
  it('creates the account and hands the person to the sign-in page', async () => {
    state.me = null
    const { router } = await renderRoute('/register')
    await fill({ name: 'Ada', email: 'ada@example.com', password: 'a long enough one' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toEqual({ registered: '1' })
    expect(await screen.findByText(copy.accountCreated)).toBeInTheDocument()
    expect(state.accounts.map((account) => account.email)).toContain('ada@example.com')
  })

  it('puts the API 422 under the input it names', async () => {
    state.me = null
    const { router } = await renderRoute('/register')
    // `igor@example.com` is already an account in the fixtures.
    await fill({ name: 'Igor', email: 'igor@example.com', password: 'a long enough one' })
    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
        /This email is already registered\./,
      ),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(router.state.location.pathname).toBe('/register')
  })

  it('refuses a short password without asking the API', async () => {
    state.me = null
    const { router } = await renderRoute('/register')
    await fill({ name: 'Ada', email: 'ada@example.com', password: 'short' })
    expect(await screen.findByText('Use at least 12 characters.')).toBeInTheDocument()
    expect(state.accounts.map((account) => account.email)).not.toContain('ada@example.com')
    expect(router.state.location.pathname).toBe('/register')
  })

  it('sends the person to sign in when registration is closed', async () => {
    state.me = null
    state.authOptions = { registration: 'closed', github: true, google: false }
    const { router } = await renderRoute('/register')
    expect(router.state.location.pathname).toBe('/login')
    expect(await screen.findByRole('link', { name: 'Continue with GitHub' })).toBeInTheDocument()
  })

  it('still renders the form when the options call fails', async () => {
    state.me = null
    server.use(http.get('/api/v1/auth/options', () => HttpResponse.error()))
    const { router } = await renderRoute('/register')
    expect(router.state.location.pathname).toBe('/register')
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeInTheDocument()
  })

  it('shows the API 403 as a banner for a form that was open when it loaded', async () => {
    state.me = null
    server.use(
      http.post('/api/v1/auth/register', () =>
        HttpResponse.json(
          { error: 'forbidden', message: 'Registration is closed.' },
          { status: 403 },
        ),
      ),
    )
    await renderRoute('/register')
    await fill({ name: 'Ada', email: 'ada@example.com', password: 'a long enough one' })
    expect(await screen.findByTestId('form-banner')).toHaveTextContent('Registration is closed.')
  })

  it('puts the password help under the field', async () => {
    state.me = null
    await renderRoute('/register')
    const password = await screen.findByLabelText('Password')
    expect(password).toHaveAccessibleDescription(/At least 12 characters\./)
    const help = screen.getByText('At least 12 characters.')
    expect(password.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
