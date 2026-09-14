import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { previewStorageKey, usePreviewChoice } from '@/components/editor/use-preview-choice'

const args = ['acme', 'main', 'landing/hero'] as const

describe('usePreviewChoice', () => {
  it('opens for a page and not for an ordinary instance, until somebody says otherwise', () => {
    const page = renderHook(() => usePreviewChoice(...args, true))
    expect(page.result.current.open).toBe(true)

    const instance = renderHook(() => usePreviewChoice(...args, false))
    expect(instance.result.current.open).toBe(false)
  })

  it('remembers a toggle for that document, and for that document only', () => {
    const { result } = renderHook(() => usePreviewChoice(...args, false))
    act(() => result.current.toggle())

    expect(result.current.open).toBe(true)
    expect(window.localStorage.getItem(previewStorageKey(...args))).toBe('open')

    const other = renderHook(() => usePreviewChoice('acme', 'main', 'other', false))
    expect(other.result.current.open).toBe(false)
  })

  it('toggles back off, and remembers that too', () => {
    const { result } = renderHook(() => usePreviewChoice(...args, true))
    act(() => result.current.toggle())

    expect(result.current.open).toBe(false)
    expect(window.localStorage.getItem(previewStorageKey(...args))).toBe('closed')
  })

  it('follows the default once it arrives, rather than the first guess', () => {
    // `kindOf` reads a second query (the schema listing), so the first render
    // does not yet know whether this document is a page.
    const { result, rerender } = renderHook(
      ({ defaultOpen }) => usePreviewChoice(...args, defaultOpen),
      { initialProps: { defaultOpen: false } },
    )
    expect(result.current.open).toBe(false)

    rerender({ defaultOpen: true })
    expect(result.current.open).toBe(true)
  })

  it('never lets a broken localStorage stop the pane from having a default', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const original = window.localStorage
    Object.defineProperty(window, 'localStorage', { value: broken, configurable: true })
    try {
      const { result } = renderHook(() => usePreviewChoice(...args, true))
      expect(result.current.open).toBe(true)
      expect(() => act(() => result.current.toggle())).not.toThrow()
    } finally {
      Object.defineProperty(window, 'localStorage', { value: original, configurable: true })
    }
  })
})
