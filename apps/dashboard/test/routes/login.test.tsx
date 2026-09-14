import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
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
})
