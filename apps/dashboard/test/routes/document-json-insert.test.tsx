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
