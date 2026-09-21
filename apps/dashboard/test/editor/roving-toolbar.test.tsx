import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRovingToolbar } from '@/components/editor/use-roving-toolbar'

/** Three controls in a strip, with one of them refusing focus outright. */
function Strip({ disabledAt }: { disabledAt?: number }) {
  const { onKeyDown, item } = useRovingToolbar(3)
  return (
    <div role="toolbar" aria-label="Strip" aria-orientation="horizontal" onKeyDown={onKeyDown}>
      {[0, 1, 2].map((index) => (
        <button
          key={index}
          type="button"
          aria-label={`Control ${index}`}
          disabled={index === disabledAt}
          aria-disabled={index === 1 && disabledAt === undefined ? true : undefined}
          {...item(index)}
        >
          {index}
        </button>
      ))}
    </div>
  )
}

describe('the toolbar’s one tab stop', () => {
  it('steps over a control that cannot take focus', async () => {
    // `tabIndex` moving onto a `disabled` button while focus stays behind is a
    // toolbar with no reachable tab stop — the keyboard tabs straight past the
    // whole strip.
    render(<Strip disabledAt={1} />)
    screen.getByRole('button', { name: 'Control 0' }).focus()
    await userEvent.keyboard('{ArrowRight}')

    const landed = screen.getByRole('button', { name: 'Control 2' })
    expect(landed).toHaveFocus()
    expect(landed).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('button', { name: 'Control 0' })).toHaveAttribute('tabindex', '-1')
  })

  it('stops on one that only says it is unavailable', async () => {
    // The opposite case, and the reason the skip is written against `disabled`
    // and not against "looks unavailable": `aria-disabled` is the form a
    // refusal takes in this toolbar precisely so somebody can reach the
    // control and be told why it does nothing.
    render(<Strip />)
    screen.getByRole('button', { name: 'Control 0' }).focus()
    await userEvent.keyboard('{ArrowRight}')

    const landed = screen.getByRole('button', { name: 'Control 1' })
    expect(landed).toHaveFocus()
    expect(landed).toHaveAttribute('tabindex', '0')
  })

  it('walks backwards past it too, and wraps', async () => {
    render(<Strip disabledAt={1} />)
    screen.getByRole('button', { name: 'Control 2' }).focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('button', { name: 'Control 0' })).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('button', { name: 'Control 2' })).toHaveFocus()
  })

  it('wraps past the end onto a control that cannot take focus', async () => {
    // The wrap and the skip together: from the last control, one arrow right
    // goes round to the first — which is disabled — and has to keep walking
    // rather than stopping on it. The two are separate arms of the loop, and a
    // skip that only worked inside the strip would leave the one stop on a
    // dead button every time somebody arrowed off the end.
    render(<Strip disabledAt={0} />)
    screen.getByRole('button', { name: 'Control 2' }).focus()
    await userEvent.keyboard('{ArrowRight}')

    const landed = screen.getByRole('button', { name: 'Control 1' })
    expect(landed).toHaveFocus()
    expect(landed).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('button', { name: 'Control 2' })).toHaveAttribute('tabindex', '-1')
  })

  it('leaves focus where it is when nothing in the strip can take it', () => {
    // Every control disabled is the state the Markdown toolbar is in before
    // its editor exists. Nothing to land on is not a reason to throw an
    // exception at somebody pressing an arrow key.
    function AllDisabled() {
      const { onKeyDown, item } = useRovingToolbar(2)
      return (
        <div role="toolbar" aria-label="Strip" onKeyDown={onKeyDown}>
          <button type="button" aria-label="Control 0" disabled {...item(0)} />
          <button type="button" aria-label="Control 1" disabled {...item(1)} />
        </div>
      )
    }
    render(
      <>
        <button type="button">Outside</button>
        <AllDisabled />
      </>,
    )
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    // On the strip itself, because nothing inside it can be focused to press a
    // key from — which is the whole state being pinned.
    fireEvent.keyDown(screen.getByRole('toolbar'), { key: 'ArrowRight' })
    expect(outside).toHaveFocus()
  })
})
