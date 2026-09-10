import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { JsonEditor } from '@/components/editor/json-editor'

/**
 * jsdom has no layout, so CodeMirror renders its document but never measures
 * it. That is enough for everything here: what is being tested is the parse —
 * whether the text is JSON, where it stopped being JSON, and what the toolbar
 * is allowed to do about it — none of which depends on a pixel.
 */
describe('JsonEditor', () => {
  it('reports invalid JSON and blocks pretty-print', async () => {
    const onValidity = vi.fn()
    render(<JsonEditor value='{"a": 1,' onChange={() => {}} onValidity={onValidity} />)

    await waitFor(() => expect(onValidity).toHaveBeenLastCalledWith(false, undefined))
    expect(screen.getByRole('button', { name: 'Pretty-print' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Unexpected end|Expected/)
  })

  it('pretty-prints valid JSON with two-space indentation', async () => {
    const onChange = vi.fn()
    render(<JsonEditor value='{"a":1,"b":[1,2]}' onChange={onChange} onValidity={() => {}} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Pretty-print' }))
    expect(onChange).toHaveBeenCalledWith('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}')
  })

  it('hands the parsed value to the caller, so a save never parses twice', async () => {
    const onValidity = vi.fn()
    render(<JsonEditor value='{"a":1}' onChange={() => {}} onValidity={onValidity} />)

    await waitFor(() => expect(onValidity).toHaveBeenLastCalledWith(true, { a: 1 }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
