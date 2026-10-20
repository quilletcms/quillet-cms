import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TokenField } from '@/components/form/token-field'

/** A box with one chip and a search input, the way the pickers fill it. */
function renderField(invalid?: boolean) {
  render(
    <TokenField
      invalid={invalid}
      tokens={
        <ul aria-label="Chosen locales">
          <li>English</li>
        </ul>
      }
    >
      <input aria-label="Locales" />
    </TokenField>,
  )
  const input = screen.getByRole('textbox', { name: 'Locales' })
  const box = input.parentElement
  if (!box) throw new Error('The input has no box around it.')
  return { input, box }
}

describe('TokenField', () => {
  it('focuses the input when the box is clicked', async () => {
    const { input, box } = renderField()
    expect(input).not.toHaveFocus()
    await userEvent.click(box)
    expect(input).toHaveFocus()
    // A chip is part of the box too: clicking its text aims at the input.
    input.blur()
    await userEvent.click(screen.getByText('English'))
    expect(input).toHaveFocus()
  })

  it('marks the box invalid', () => {
    const { box } = renderField(true)
    expect(box).toHaveAttribute('data-invalid', 'true')
  })

  it('does not mark a valid box', () => {
    const { box } = renderField()
    expect(box).not.toHaveAttribute('data-invalid')
  })
})
