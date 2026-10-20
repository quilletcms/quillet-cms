import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { SubmitButton } from '@/components/form/submit-button'

describe('SubmitButton', () => {
  it('is an enabled submit button named for its action when idle', () => {
    render(<SubmitButton pending={false} idle="Sign in" busy="Signing in…" />)
    const button = screen.getByRole('button', { name: 'Sign in' })
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toBeEnabled()
  })

  it('is disabled and says what it is doing while pending', () => {
    render(<SubmitButton pending idle="Sign in" busy="Signing in…" />)
    const button = screen.getByRole('button', { name: 'Signing in…' })
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toBeDisabled()
  })
})
