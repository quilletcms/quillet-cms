import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { preferJsonView, renderRoute } from '../render'
import { state } from '../msw/state'

/**
 * The JSON view's way to a file (spec §9.6).
 *
 * Through the route rather than through the editor component, because what is
 * being tested is the wiring: which documents are offered the button, that it
 * opens the picker with no `accept`, and that what comes back lands in the
 * text where the person was typing.
 */
describe('inserting a file into the JSON view', () => {
  it('offers Insert file… on a json document and writes the pointer at the cursor', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')

    await userEvent.click(screen.getByRole('button', { name: 'Insert file…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'note.pdf' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const id = state.assets[1].id
    await waitFor(() => expect(editor).toHaveTextContent(`{ "$asset": "${id}" }`))
    // Back where the person was: the picker was a detour from typing.
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it('offers every file, not only images: the text has no schema to ask', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert file…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    // Both seeded files — the PNG and the PDF — and the Type select that only
    // a picker with no `accept` of its own draws.
    expect(await within(dialog).findByRole('option', { name: 'dot.png' })).toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: 'note.pdf' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Type')).toBeInTheDocument()
  })

  it('offers it on no markdown document and on no schema', async () => {
    await renderRoute('/p/acme/docs/docs/intro')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert file…' })).toBeNull()

    preferJsonView('_schemas/hero')
    await renderRoute('/p/acme/docs/_schemas/hero')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert file…' })).toBeNull()
  })
})

/**
 * The JSON view's way to a reference.
 *
 * Through the route for the reason the file tests go through it: what is being
 * tested is the wiring — which documents are offered the button, which
 * documents the picker offers, and that what comes back lands in the text where
 * the person was typing.
 */
describe('inserting a component into the JSON view', () => {
  it('offers Insert component… on a json document and writes the reference at the cursor', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    // A row names one document, so clicking it takes it: the same gesture the
    // form field's picker answers to.
    await userEvent.click(await within(dialog).findByRole('option', { name: /Spring/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await waitFor(() => expect(editor).toHaveTextContent('{ "$ref": "landing/spring" }'))
    // Back where the person was: the picker was a detour from typing.
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it('offers only the documents a reference can resolve', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    const options = await within(dialog).findAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      // The component beside the name, so an instance is recognisable without
      // a filter. Titleless json documents are offered under their key.
      'Springlanding/springpage',
      'Old indexnotes/old_index',
    ])
  })

  it('narrows the list by title or by key', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    await within(dialog).findAllByRole('option')

    // By key: `notes/old_index` is titled "Old index", so a needle only its
    // key holds proves the key is searched too.
    await userEvent.type(within(dialog).getByLabelText('Search by title or key'), 'notes/')
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(1))
    expect(within(dialog).getByRole('option')).toHaveTextContent('notes/old_index')
  })

  it('is choosable from the keyboard, with nothing armed until somebody moves to it', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/docs/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a document' })
    // The list is the tab stop and names its own active option, the shape the
    // file picker's listbox already has: one stop, arrows to move, Enter to
    // take.
    const list = await within(dialog).findByRole('listbox', { name: 'Documents' })
    list.focus()
    expect(list).toHaveFocus()

    // Enter before an arrow takes nothing: an opened dialog whose first row is
    // already armed is one keystroke away from a document nobody looked at.
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(editor).toHaveTextContent('{ "$ref": "landing/spring" }'))
  })

  it('offers it on no markdown document and on no schema', async () => {
    await renderRoute('/p/acme/docs/docs/intro')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert component…' })).toBeNull()

    preferJsonView('_schemas/hero')
    await renderRoute('/p/acme/docs/_schemas/hero')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert component…' })).toBeNull()
  })
})
