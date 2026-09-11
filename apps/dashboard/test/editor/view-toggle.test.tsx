import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useViewChoice, viewStorageKey, type View } from '@/components/editor/use-view-choice'
import { ViewToggle } from '@/components/editor/view-toggle'

const PANELS: Record<View, string> = { form: 'panel-form', json: 'panel-json' }

const REASON = 'Arrays of objects are not editable as a form yet.'

function renderToggle(view: View, unavailable: string | null = null) {
  const onChange = vi.fn()
  render(<ViewToggle view={view} onChange={onChange} unavailable={unavailable} panelIds={PANELS} />)
  return { onChange }
}

const tab = (name: string) => screen.getByRole('tab', { name })

describe('the Form/JSON toggle', () => {
  it('is a tablist of two tabs, each naming the panel it controls', () => {
    renderToggle('form')

    expect(screen.getByRole('tablist', { name: 'Document view' })).toBeInTheDocument()
    expect(tab('Form')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Form')).toHaveAttribute('aria-controls', PANELS.form)
    expect(tab('JSON')).toHaveAttribute('aria-selected', 'false')
    expect(tab('JSON')).toHaveAttribute('aria-controls', PANELS.json)
  })

  it('is one tab stop, and the arrows move within it', async () => {
    const { onChange } = renderToggle('form')

    // The roving part: only the selected tab is reachable with Tab.
    expect(tab('Form')).toHaveAttribute('tabindex', '0')
    expect(tab('JSON')).toHaveAttribute('tabindex', '-1')

    tab('Form').focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tab('JSON')).toHaveFocus()
    expect(onChange).toHaveBeenCalledWith('json')

    await userEvent.keyboard('{ArrowLeft}')
    expect(tab('Form')).toHaveFocus()
  })

  it('switches on a click', async () => {
    const { onChange } = renderToggle('form')
    await userEvent.click(tab('JSON'))
    expect(onChange).toHaveBeenCalledWith('json')
  })

  it('says why the form is unavailable, on the tab and beside it', () => {
    renderToggle('json', REASON)

    expect(tab('Form')).toHaveAttribute('aria-disabled', 'true')
    expect(tab('Form')).toHaveAttribute('aria-description', REASON)
    // And in plain sight, for everybody who is not reading the tab's own
    // attributes: a control that is off with no reason given is a bug report.
    expect(screen.getByText(REASON)).toBeInTheDocument()
  })

  it('refuses to go to a form that is unavailable, by click or by arrow', async () => {
    const { onChange } = renderToggle('json', REASON)

    await userEvent.click(tab('Form'))
    expect(onChange).not.toHaveBeenCalled()

    tab('JSON').focus()
    await userEvent.keyboard('{ArrowLeft}')
    // Focusable, so the reason can be read — and still not a way in.
    expect(tab('Form')).toHaveFocus()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not re-choose the view that is already on screen', async () => {
    // The form is unavailable, so the person was *sent* here rather than
    // choosing it. A click on JSON that were treated as a choice would rewrite
    // a remembered "form" into a preference nobody ever expressed.
    const sent = renderToggle('json', REASON)
    await userEvent.click(tab('JSON'))
    expect(sent.onChange).not.toHaveBeenCalled()

    cleanup()
    const chosen = renderToggle('form')
    await userEvent.click(tab('Form'))
    expect(chosen.onChange).not.toHaveBeenCalled()
  })

  it('always lets the JSON view be reached, which is the escape hatch', async () => {
    const { onChange } = renderToggle('form', null)
    await userEvent.click(tab('JSON'))
    expect(onChange).toHaveBeenCalledWith('json')
  })
})

describe('which view a document opens in', () => {
  const key = viewStorageKey('acme', 'main', 'landing/hero')

  it('is the form for a schema that allows one, until somebody says otherwise', () => {
    const { result } = renderHook(() => useViewChoice(key, 'form'))
    expect(result.current.view).toBe('form')
  })

  it('is the JSON view for a schema that does not', () => {
    const { result } = renderHook(() => useViewChoice(key, 'json'))
    expect(result.current.view).toBe('json')
  })

  it('remembers the choice for that document, and for that document only', () => {
    const { result } = renderHook(() => useViewChoice(key, 'form'))
    act(() => result.current.choose('json'))

    expect(result.current.view).toBe('json')
    expect(window.localStorage.getItem(key)).toBe('json')
    // A second document with a simple schema still opens as a form.
    const other = renderHook(() => useViewChoice(viewStorageKey('acme', 'main', 'other'), 'form'))
    expect(other.result.current.view).toBe('form')
  })

  it('follows the default once the schema has arrived, rather than the first guess', () => {
    // The binding is fetched, so the first render of a document bound to a
    // simple schema does not know that yet.
    const { result, rerender } = renderHook(({ fallback }) => useViewChoice(key, fallback), {
      initialProps: { fallback: 'json' as View },
    })
    expect(result.current.view).toBe('json')

    rerender({ fallback: 'form' })
    expect(result.current.view).toBe('form')
  })

  it('opens anyway when the browser will not let anything be remembered', () => {
    const storage = window.localStorage
    const throwing = {
      getItem: () => {
        throw new Error('access denied')
      },
      setItem: () => {
        throw new Error('access denied')
      },
    }
    Object.defineProperty(window, 'localStorage', { value: throwing, configurable: true })
    try {
      const { result } = renderHook(() => useViewChoice(key, 'form'))
      expect(result.current.view).toBe('form')
      // And choosing still works — it is simply not remembered.
      act(() => result.current.choose('json'))
      expect(result.current.view).toBe('json')
    } finally {
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    }
  })
})
