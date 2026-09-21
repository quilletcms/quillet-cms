import { describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'
import { readOnlyLabel } from '@/components/editor/content-label'

const DOC = '# Guide\n\nAn intro.\n\n- One\n- Two\n'

function editor(value: string, onChange: (next: string) => void) {
  return (
    <MarkdownDocumentEditor
      slug="acme"
      documentKey="guides/intro"
      locale="en-US"
      value={value}
      onChange={onChange}
      expanded={false}
      onExpandedChange={() => {}}
    />
  )
}

function open(value: string, onChange = vi.fn()) {
  render(editor(value, onChange))
  return onChange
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
    const { rerender } = render(editor(DOC, onChange))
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
    render(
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
