import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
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
})
