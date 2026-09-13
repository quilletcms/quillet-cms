import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { forEachDiagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import { JsonEditor, type JsonEditorApi } from '@/components/editor/json-editor'

/** Every lint marker the editor is holding, in document order. */
function diagnosticsIn(container: HTMLElement) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  const found: { from: number; to: number; message: string }[] = []
  if (view)
    forEachDiagnostic(view.state, (d, from, to) => found.push({ from, to, message: d.message }))
  return found
}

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
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The document ends before it is finished — a bracket or brace is still open.',
    )
  })

  it('shows the plain-words message rather than the V8 sentence', async () => {
    const { container } = render(
      <JsonEditor value={'{"a": 1,}'} onChange={() => {}} onValidity={() => {}} />,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Line 1, column 9: a property name was expected here.',
    )
    expect(screen.queryByText(/JSON\.parse|SyntaxError|position \d+/)).toBeNull()
    // The marker in the gutter says the same thing, at the same place.
    await waitFor(() => expect(diagnosticsIn(container)).toHaveLength(1))
    expect(diagnosticsIn(container)[0]).toEqual({
      from: 8,
      to: 8,
      message: 'Line 1, column 9: a property name was expected here.',
    })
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

  it('marks each schema problem where its field is, without touching the parse marker', async () => {
    const value = '{\n  "title": 5\n}'
    const { container } = render(
      <JsonEditor
        value={value}
        onChange={() => {}}
        onValidity={() => {}}
        diagnostics={[{ path: 'content.title', message: 'Must be a string.' }]}
      />,
    )

    await waitFor(() => expect(diagnosticsIn(container)).toHaveLength(1))
    const [marker] = diagnosticsIn(container)
    expect(marker.message).toBe('Must be a string.')
    // On the field itself rather than at the top of the document.
    expect(value.slice(marker.from, marker.to)).toBe('"title"')
  })

  it('marks the object a missing field belongs to, since there is nothing else to point at', async () => {
    const value = '{\n  "subtitle": "Hi"\n}'
    const { container } = render(
      <JsonEditor
        value={value}
        onChange={() => {}}
        onValidity={() => {}}
        diagnostics={[{ path: 'content.title', message: 'Missing `title`.' }]}
      />,
    )

    await waitFor(() => expect(diagnosticsIn(container)).toHaveLength(1))
    const [marker] = diagnosticsIn(container)
    expect(value.slice(marker.from, marker.to)).toBe('{')
  })

  it('takes new diagnostics without being rebuilt', async () => {
    const props = {
      value: '{\n  "title": 5\n}',
      onChange: () => {},
      onValidity: () => {},
    }
    const { container, rerender } = render(<JsonEditor {...props} diagnostics={[]} />)
    await waitFor(() => expect(diagnosticsIn(container)).toHaveLength(0))
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
    view!.dispatch({ selection: { anchor: 5 } })

    rerender(
      <JsonEditor
        {...props}
        diagnostics={[{ path: 'content.title', message: 'Must be a string.' }]}
      />,
    )
    await waitFor(() => expect(diagnosticsIn(container)).toHaveLength(1))

    // The same editor, not a new one: a list of problems must not cost the
    // cursor, the undo history or the scroll position.
    expect(EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)).toBe(view)
    expect(view!.state.selection.main.head).toBe(5)
  })

  it('focuses the editor at a position on request', async () => {
    const ready: JsonEditorApi[] = []
    const { container } = render(
      <JsonEditor
        value={'{\n  "title": 5\n}'}
        onChange={() => {}}
        onValidity={() => {}}
        onReady={(api) => {
          if (api) ready.push(api)
        }}
      />,
    )

    await waitFor(() => expect(ready).not.toHaveLength(0))
    ready[0].focusAt(4)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
    expect(view!.state.selection.main.head).toBe(4)
  })

  it('inserts text over the selection through its api, as one undoable edit', async () => {
    const ready: JsonEditorApi[] = []
    const onChange = vi.fn()
    const { container } = render(
      <JsonEditor
        value='{"hero": null}'
        onChange={onChange}
        onValidity={() => {}}
        onReady={(api) => {
          if (api) ready.push(api)
        }}
      />,
    )

    await waitFor(() => expect(ready).not.toHaveLength(0))
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    // The `null` in `{"hero": null}`.
    view.dispatch({ selection: { anchor: 9, head: 13 } })
    ready[0].insertText('{ "$asset": "abc" }')

    // The text only: CodeMirror hands its own `ViewUpdate` along as a second
    // argument, which is not part of what this asserts.
    expect(onChange.mock.lastCall?.[0]).toBe('{"hero": { "$asset": "abc" }}')
    // Back in the text afterwards: the picker was a detour from typing.
    expect(view.hasFocus).toBe(true)
  })

  it('inserts at the cursor when nothing is selected', async () => {
    const ready: JsonEditorApi[] = []
    const onChange = vi.fn()
    const { container } = render(
      <JsonEditor
        value="{}"
        onChange={onChange}
        onValidity={() => {}}
        onReady={(api) => {
          if (api) ready.push(api)
        }}
      />,
    )

    await waitFor(() => expect(ready).not.toHaveLength(0))
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    view.dispatch({ selection: { anchor: 1 } })
    ready[0].insertText('"a": 1')
    expect(onChange.mock.lastCall?.[0]).toBe('{"a": 1}')
  })

  it('draws the tools it is handed in the toolbar, after Pretty-print', () => {
    render(
      <JsonEditor
        value="{}"
        onChange={() => {}}
        onValidity={() => {}}
        tools={<button type="button">Insert file…</button>}
      />,
    )
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Pretty-print',
      'Insert file…',
    ])
  })

  it('draws no toolbar at all when the body is read-only, tools included', () => {
    render(
      <JsonEditor
        value="{}"
        onChange={() => {}}
        onValidity={() => {}}
        readOnly
        tools={<button type="button">Insert file…</button>}
      />,
    )
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})
