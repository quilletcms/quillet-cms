import { useState, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'
import { readOnlyLabel } from '@/components/editor/content-label'

/**
 * The query client the surface now needs: a Markdown body can hold a picture,
 * and the editor asks the project for the upload cap before it will take a
 * pasted one. As a `wrapper` rather than around each tree, because half these
 * tests `rerender` and a wrapper is the only form of it that survives one.
 */
function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const mount = (ui: ReactElement) => render(ui, { wrapper: Providers })

const DOC = '# Guide\n\nAn intro.\n\n- One\n- Two\n'

const RAW = '# Title\n\n<div>raw</div>\n'

function editor(
  value: string,
  onChange: (next: string) => void,
  where: { documentKey?: string; locale?: string } = {},
) {
  return (
    <MarkdownDocumentEditor
      slug="acme"
      documentKey={where.documentKey ?? 'guides/intro'}
      locale={where.locale ?? 'en-US'}
      value={value}
      onChange={onChange}
      expanded={false}
      onExpandedChange={() => {}}
    />
  )
}

function open(value: string, onChange = vi.fn()) {
  mount(editor(value, onChange))
  return onChange
}

/**
 * The editor with a draft behind it, so an edit comes back through `value` the
 * way the real screen returns it — which is the only way to tell a keystroke
 * apart from a body arriving from somewhere else.
 */
function Editing({ initial, onEdit }: { initial: string; onEdit?: (next: string) => void }) {
  const [value, setValue] = useState(initial)
  return editor(value, (next) => {
    onEdit?.(next)
    setValue(next)
  })
}

/**
 * Replaces the Source text the way a person would, at the level jsdom can
 * reach: CodeMirror listens for DOM mutations a real browser makes and jsdom
 * makes none, so the change goes in through the view it would have produced.
 * The same helper the route tests use.
 */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

describe('a Markdown document', () => {
  it('opens in Visual, drawing structure rather than markup', async () => {
    open(DOC)
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    // A heading is a heading: the `#` is gone and an `<h1>` is there.
    expect(within(surface).getByRole('heading', { level: 1, name: 'Guide' })).toBeInTheDocument()
    expect(surface.textContent).not.toContain('#')
    expect(within(surface).getAllByRole('listitem')).toHaveLength(2)
  })

  it('never reports a change for a document nobody edited', async () => {
    // Success criterion 2, and the reason the round trip is byte-identical:
    // mounting, parsing, serialising and switching mode are all views of the
    // same string, and none of them is an edit.
    const onChange = open(DOC)
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes a body from outside without reporting it back', async () => {
    // A reload, a restore, a conflict resolved: the draft hands the editor a
    // body it never wrote, and putting that on screen is not an edit either.
    const onChange = vi.fn()
    const { rerender } = mount(editor(DOC, onChange))
    await screen.findByRole('textbox', { name: 'Document content' })

    rerender(editor('# Restored\n', onChange))

    const surface = screen.getByRole('textbox', { name: 'Document content' })
    await waitFor(() =>
      expect(
        within(surface).getByRole('heading', { level: 1, name: 'Restored' }),
      ).toBeInTheDocument(),
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it('serialises a toolbar action into the Markdown the contract names', async () => {
    const onChange = open('Plain.\n')
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.keyboard('{Control>}a{/Control}')
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }))

    expect(onChange).toHaveBeenLastCalledWith('**Plain.**\n')
  })

  it('turns typed Markdown into structure, and stores it as Markdown', async () => {
    const onChange = open('')
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.keyboard('## Steps{Enter}- One{Enter}Two')

    expect(within(surface).getByRole('heading', { level: 2, name: 'Steps' })).toBeInTheDocument()
    expect(onChange).toHaveBeenLastCalledWith('## Steps\n\n- One\n- Two\n')
  })

  it('opens a document it cannot represent in Source, and says why', async () => {
    open('# Title\n\n<div>raw</div>\n')
    const source = await screen.findByRole('tab', { name: 'Source' })
    expect(source).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent(
      "This document uses Markdown the visual editor can't represent (raw HTML), so it opens in Source to keep it intact.",
    )
  })

  it('loses nothing in a document it cannot represent', async () => {
    const body = '# Title\n\n<div>raw</div>\n'
    const onChange = open(body)
    await screen.findByRole('tab', { name: 'Source' })
    expect(onChange).not.toHaveBeenCalled()
    expect(
      (await screen.findByRole('textbox', { name: 'Document content' })).textContent,
    ).toContain('<div>raw</div>')
  })

  it('reports nothing for a body it will respell until somebody edits it', async () => {
    // The no-op guarantee is not about canonical bodies only: opening `*`
    // bullets in Visual parses and serialises them, and neither is an edit.
    // The respelling happens on the first keystroke, which is somebody's.
    const onChange = open('* One\n* Two\n')
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('offers Visual once the raw HTML is out, and takes nobody there', async () => {
    const { container } = mount(<Editing initial={RAW} />)
    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')

    retype(container, '# Title\n')

    // Available now — and still Source, because a writer deleting the last
    // `<` of a `<div>` has not asked to change editor.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Visual' })).not.toHaveAttribute('aria-disabled'),
    )
    expect(screen.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('status')).toBeNull()

    // And the tab works when it is pressed, which is what enabling it promised.
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    expect(within(surface).getByRole('heading', { level: 1, name: 'Title' })).toBeInTheDocument()
  })

  it('stays in Visual when what is being typed reads as something it refuses', async () => {
    mount(<Editing initial={'Plain.\n'} />)
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    // Pasted rather than typed, for the reason `richtext.test.tsx` gives: a
    // keystroke through ProseMirror in jsdom is a race, and a paste is one
    // event down the same path. No space on either end of it: where the caret
    // lands after a click is jsdom's business, and a space at the edge of a
    // paragraph is one the parser drops — a spelling difference, which is a
    // second thing for this test to be about.
    await userEvent.paste('$x = 1$')

    await waitFor(() => expect(surface).toHaveTextContent('$x = 1$'))
    // Half a formula, or a price list, or a template — whichever it is, it is
    // what somebody is in the middle of writing, and an editor that changed
    // mode underneath them would be worse than any notice.
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('treats a body arriving from outside as a document opening', async () => {
    // A restore, or a conflict resolved: the body in the draft is not the one
    // the writer chose Visual for, and the choice was about that body.
    const onChange = vi.fn()
    const { rerender } = mount(editor(DOC, onChange))
    await screen.findByRole('textbox', { name: 'Document content' })
    // Picked by hand, so `visual` is theirs rather than merely the default.
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')

    rerender(editor(RAW, onChange))

    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent("can't represent (raw HTML)")
    // And nothing about any of it was an edit.
    expect(onChange).not.toHaveBeenCalled()
  })

  it('leaves a reader of a refused body in Source when a clean one arrives', async () => {
    // Nothing chosen and nothing remembered: Source is where the refused body
    // put them. A replacement moves nobody between editors unless it must, so
    // what changes is the tab becoming available and nothing else.
    const onChange = vi.fn()
    const { rerender } = mount(editor(RAW, onChange))
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    rerender(editor(DOC, onChange))

    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByRole('status')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('reopens when a restore puts back the very body the editor opened on', async () => {
    // The shape a comparison against the *opening* body cannot see: the raw
    // HTML is taken out, Visual is entered, and then a restore hands the
    // original back. It equals what this editor opened on and is nothing it
    // ever wrote, so it is a body arriving from outside like any other.
    function Restorable() {
      const [value, setValue] = useState(RAW)
      return (
        <>
          <button type="button" onClick={() => setValue(RAW)}>
            Restore v1
          </button>
          {editor(value, setValue)}
        </>
      )
    }
    const { container } = mount(<Restorable />)
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    retype(container, '# Title\n')
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Visual' })).not.toHaveAttribute('aria-disabled'),
    )
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Restore v1' }))

    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent("can't represent (raw HTML)")
    // And the raw HTML is text in the Source editor rather than text inside
    // TipTap, which is the thing the notice exists to promise.
    expect(screen.getByRole('textbox', { name: 'Document content' }).textContent).toContain(
      '<div>raw</div>',
    )
  })

  it('does not rebuild the surface when the draft echoes what it wrote', async () => {
    // The invariant `MarkdownDocumentEditorProps.value` documents: the draft
    // hands back exactly the string it was given, so a keystroke is recognised
    // rather than mistaken for a body arriving from outside. Were it not, this
    // editor would rebuild its surface — and lose the caret, the selection and
    // the undo history — once per letter typed.
    const edits = vi.fn()
    mount(<Editing initial={'Plain.\n'} onEdit={edits} />)
    const before = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(before)
    await userEvent.paste('!')

    await waitFor(() => expect(edits).toHaveBeenCalled())
    expect(screen.getByRole('textbox', { name: 'Document content' })).toBe(before)
  })

  it('reopens on a body Visual cannot hold even when this editor wrote it', async () => {
    // `report` is the `onChange` of both surfaces, so raw HTML typed in Source
    // is in the list of what this editor has said. A restore handing that body
    // back after the writer has moved on to Visual is still a body Visual
    // cannot hold, and recognising the bytes must not be what lets it in.
    function Restorable() {
      const [value, setValue] = useState('# Title\n')
      return (
        <>
          <button type="button" onClick={() => setValue(RAW)}>
            Restore the draft
          </button>
          {editor(value, setValue)}
        </>
      )
    }
    const { container } = mount(<Restorable />)
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))

    // Typed in Source and then taken back out: both bodies are this editor's
    // own emissions now, the refused one included.
    retype(container, RAW)
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true'),
    )
    retype(container, '# Title\n')
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Visual' })).not.toHaveAttribute('aria-disabled'),
    )
    await userEvent.click(screen.getByRole('tab', { name: 'Visual' }))
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Restore the draft' }))

    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent("can't represent (raw HTML)")
    // The whole point of the reopening: the raw HTML is text in the Source
    // editor rather than literal text inside TipTap.
    expect(screen.getByRole('textbox', { name: 'Document content' }).textContent).toContain(
      '<div>raw</div>',
    )
  })

  it('leaves the Source editor standing while the raw HTML is being typed', async () => {
    // The other side of the same rule. A body Visual cannot hold is the
    // writer's own typing while Source is the surface it is being typed into,
    // and rebuilding that surface would cost a caret per letter. The live
    // check has already disabled the tab; nothing else has to happen.
    const { container } = mount(<Editing initial={'# Title\n'} />)
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    const before = await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, RAW)
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(screen.getByRole('textbox', { name: 'Document content' })).toBe(before)

    retype(container, '# Title\n\n<div>raw</div>\n\n<p>more</p>\n')
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Document content' }).textContent).toContain(
        '<p>more</p>',
      ),
    )
    expect(screen.getByRole('textbox', { name: 'Document content' })).toBe(before)
  })

  it('leaves somebody in Visual when a body Visual can hold arrives', async () => {
    const onChange = vi.fn()
    const { rerender } = mount(editor(DOC, onChange))
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')
    // Storage says Source — a second tab on this document, left in the text.
    // What is on screen is still Visual, and a body arriving is not a reason
    // to take somebody out of the editor they are reading in.
    window.localStorage.setItem('quillet.markdown-mode.acme.guides/intro.en-US', 'source')

    rerender(editor('# Restored\n', onChange))

    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await waitFor(() =>
      expect(
        within(surface).getByRole('heading', { level: 1, name: 'Restored' }),
      ).toBeInTheDocument(),
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it('drops the respelling note once the writer has respelt it', async () => {
    const edits = vi.fn()
    mount(<Editing initial={'* One\n* Two\n'} onEdit={edits} />)
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Opening this in Visual will rewrite some Markdown spelling',
    )

    await userEvent.click(surface)
    await userEvent.paste('!')

    // The note promised a rewrite on the first edit; the first edit has
    // happened, the bullets are `-`, and a promise already kept is noise.
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(edits).toHaveBeenCalledTimes(1)
    // Where the caret was is jsdom's business — there is no layout, so a click
    // lands wherever the DOM selection happened to be. What the rewrite did is
    // the assertion: the bullets are `-` now, and there is no `*` left.
    const written = String(edits.mock.lastCall?.[0])
    expect(written).toMatch(/^- /m)
    expect(written).not.toContain('*')
  })

  it('asks again about the document when the document under it changes', async () => {
    // A mode remembered for the *other* document, which this one must not use
    // and must not ignore once it is the one on screen.
    window.localStorage.setItem('quillet.markdown-mode.acme.guides/other.en-US', 'source')
    const onChange = vi.fn()
    const { rerender } = mount(editor(DOC, onChange))
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // Another document in the same slot: everything settled at open — the
    // remembered mode, and the check on the body — is settled again for it.
    rerender(editor(DOC, onChange, { documentKey: 'guides/other' }))
    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).not.toHaveAttribute('aria-disabled')

    // And again, on a body it refuses.
    rerender(editor(RAW, onChange, { documentKey: 'guides/raw' }))
    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('status')).toHaveTextContent("can't represent (raw HTML)")
  })

  it('warns before rewriting a spelling it will normalise', async () => {
    open('* One\n* Two\n')
    expect(await screen.findByRole('tab', { name: 'Visual' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Opening this in Visual will rewrite some Markdown spelling',
    )
  })

  it('gives the keyboard back to the Link button when the dialog is dismissed', async () => {
    // The dialog is unmounted by its closing, so Radix's focus scope never
    // restores anything — without a restore of our own the keyboard lands on
    // `<body>`, which is nowhere, and the way back into the toolbar is a
    // guess. Escape rather than Cancel because it is the press that leaves no
    // button under the pointer to have moved focus by itself.
    open(DOC)
    const link = await screen.findByRole('button', { name: 'Link' })
    await userEvent.click(link)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Link' })).toHaveFocus()
  })

  it('leaves the caret in the body when a link has just been applied', async () => {
    // The other half of the restore, and why the dialog says which close this
    // was rather than the toolbar reading the DOM: Apply puts the caret back
    // where the writing is, and TipTap does that a frame later — so a toolbar
    // that looked at `document.activeElement` would find `<body>`, take the
    // keyboard, and end every link with a trip back into the text.
    open('Plain.\n')
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.keyboard('{Control>}a{/Control}')
    await userEvent.click(screen.getByRole('button', { name: 'Link' }))
    await userEvent.type(await screen.findByLabelText('Address'), 'https://example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Link' })).not.toHaveFocus()
  })

  it('says nothing about spelling above a document nobody has written yet', async () => {
    // `''` is what the API stores for a new Markdown document. A round trip
    // that answered `'\n'` would call every one of them non-canonical, so the
    // first thing a writer met on a blank page was a warning about spelling
    // that is not there.
    open('')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('leaves an emptied document empty rather than one newline long', async () => {
    // Typing a word and deleting it again is not an edit that adds a byte.
    const onChange = vi.fn()
    mount(<Editing initial={''} onEdit={onChange} />)
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste('x')
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('x\n'))

    await userEvent.keyboard('{Backspace}')
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(''))
  })

  it('remembers the mode per document', async () => {
    open(DOC)
    await userEvent.click(await screen.findByRole('tab', { name: 'Source' }))
    expect(window.localStorage.getItem('quillet.markdown-mode.acme.guides/intro.en-US')).toBe(
      'source',
    )

    cleanup()
    open(DOC)
    expect(await screen.findByRole('tab', { name: 'Source' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('shows a read-only body without a toolbar', async () => {
    mount(
      <MarkdownDocumentEditor
        slug="acme"
        documentKey="guides/intro"
        locale="de-DE"
        value={DOC}
        onChange={() => {}}
        readOnly
        label={readOnlyLabel('en-US')}
        expanded={false}
        onExpandedChange={() => {}}
      />,
    )
    expect(
      await screen.findByRole('textbox', { name: 'en-US content, read-only' }),
    ).toHaveAttribute('contenteditable', 'false')
    expect(screen.queryByRole('toolbar', { name: 'Formatting' })).toBeNull()
  })
})
