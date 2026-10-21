import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PasswordInput } from '@/components/form/password-input'

describe('PasswordInput', () => {
  it('shows and hides what was typed', async () => {
    render(<PasswordInput id="password" aria-label="Password" />)
    const input = screen.getByLabelText('Password')
    await userEvent.type(input, 'secret value')
    expect(input).toHaveAttribute('type', 'password')

    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(input).toHaveAttribute('type', 'text')
    const toggle = screen.getByRole('button', { name: 'Hide' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toHaveAttribute('aria-controls', 'password')
    expect(input).toHaveValue('secret value')
  })

  // A `<button>` in a form submits it unless told otherwise, and showing a
  // password is not a reason to sign in.
  it('is not a submit button', async () => {
    const spy = vi.fn((event: React.FormEvent) => event.preventDefault())
    render(
      <form onSubmit={spy}>
        <PasswordInput aria-label="Password" />
      </form>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(spy).not.toHaveBeenCalled()
  })

  // The browser suite finds the field with a substring match on "Password", so
  // the toggle must not be named anything that contains it.
  it('keeps the field labelled Password', () => {
    render(
      <>
        <label htmlFor="pw">Password</label>
        <PasswordInput id="pw" />
      </>,
    )
    expect(screen.getByLabelText('Password').tagName).toBe('INPUT')
    expect(screen.queryAllByLabelText(/password/i)).toHaveLength(1)
  })
  // react-hook-form registers through the ref, and focuses the field it
  // refuses with it, so it has to land on the input and not the wrapper.
  it('hands its ref to the input', () => {
    const ref = createRef<HTMLInputElement>()
    render(<PasswordInput ref={ref} aria-label="Password" />)
    expect(ref.current).toBe(screen.getByLabelText('Password'))
  })
})
