import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FallbackBadge } from '@/components/editor/fallback-badge'

describe('FallbackBadge', () => {
  // The badge is a `span` with nothing to press, so the only thing that keeps
  // its explanation reachable without a pointer is the tab stop it is given.
  it('reaches the fallback explanation with the keyboard', async () => {
    render(<FallbackBadge locale="de" defaultLocale="en" />)
    await userEvent.tab()
    expect(screen.getByText('Inherited from en')).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This field has no de value; readers get the en value until you add one.',
    )
  })

  it('words the consequence for a whole document when that is what is inherited', async () => {
    render(<FallbackBadge locale="de" defaultLocale="en" scope="document" />)
    await userEvent.tab()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This document has no de version; readers get the en one until you write it.',
    )
  })
})
