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
    await renderRoute('/p/acme/content/landing/hero')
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
    await renderRoute('/p/acme/content/landing/hero')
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
    await renderRoute('/p/acme/content/docs/intro')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert file…' })).toBeNull()

    preferJsonView('_schemas/hero')
    await renderRoute('/p/acme/content/_schemas/hero')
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
    await renderRoute('/p/acme/content/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    // The dialog opens on New block; these are about the other mode.
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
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
    await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    // The dialog opens on New block; these are about the other mode.
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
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
    await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    // The dialog opens on New block; these are about the other mode.
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
    await within(dialog).findAllByRole('option')

    // By key: `notes/old_index` is titled "Old index", so a needle only its
    // key holds proves the key is searched too.
    await userEvent.type(within(dialog).getByLabelText('Search by title or key'), 'notes/')
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(1))
    expect(within(dialog).getByRole('option')).toHaveTextContent('notes/old_index')
  })

  it('is choosable from the keyboard, with nothing armed until somebody moves to it', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/content/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    // The dialog opens on New block; these are about the other mode.
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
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
    await renderRoute('/p/acme/content/docs/intro')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert component…' })).toBeNull()

    preferJsonView('_schemas/hero')
    await renderRoute('/p/acme/content/_schemas/hero')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('button', { name: 'Insert component…' })).toBeNull()
  })
})

/**
 * The JSON view's way to a component inline (spec §2.2).
 *
 * The other half of the dialog: a reference points at a document that exists,
 * a block is the component itself, here, in this body — and it needs nothing
 * to exist first, which is the state a project with no instances is in.
 */
describe('inserting a component as a block', () => {
  it('offers every component and writes its seeded shape at the cursor', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/content/landing/hero')
    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}{End}{/Control}')

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    // New block is the mode that opens: it is the one that works with nothing
    // set up.
    const blocks = await within(dialog).findByRole('listbox', { name: 'Components' })
    await userEvent.click(within(blocks).getByRole('option', { name: /hero/ }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(editor).toHaveTextContent('"_component": "hero"'))
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it('switches to the reference mode and back, each keeping its own list', async () => {
    preferJsonView('landing/hero')
    await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
    expect(await within(dialog).findByRole('listbox', { name: 'Components' })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
    const documents = await within(dialog).findByRole('listbox', { name: 'Documents' })
    expect(within(documents).getAllByRole('option').length).toBeGreaterThan(0)

    await userEvent.click(within(dialog).getByRole('tab', { name: 'New block' }))
    expect(within(dialog).getByRole('listbox', { name: 'Components' })).toBeInTheDocument()
  })
})

/**
 * A component that embeds another seeds both levels (spec §2.2).
 *
 * The closure is walked across renders — `hero`'s body names `cta`, and only
 * then is `cta` asked for — so an insert that fired the moment the *chosen*
 * body arrived would write a block with the embedded field missing, and the
 * API would refuse it for a required property nobody left out.
 */
it('waits for the whole closure before writing the block', async () => {
  // A component the open document is *not* bound to, embedding one nothing on
  // this screen has read: both bodies are cold, so the closure really is
  // walked across renders rather than found in the cache.
  const page = state.documents.get('_schemas/page@en-US')!
  page.content = {
    type: 'object',
    properties: { title: { type: 'string' }, site: { $ref: 'settings' } },
    required: ['title', 'site'],
    additionalProperties: false,
  }

  preferJsonView('landing/hero')
  await renderRoute('/p/acme/content/landing/hero')
  const editor = await screen.findByRole('textbox', { name: 'Document content' })
  await userEvent.click(editor)
  await userEvent.keyboard('{Control>}{End}{/Control}')

  await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
  const blocks = await within(dialog).findByRole('listbox', { name: 'Components' })
  await userEvent.click(within(blocks).getByRole('option', { name: /page/ }))

  await waitFor(() => expect(editor).toHaveTextContent('"_component": "page"'))
  // `settings` is a second request that only starts once `page`'s body names
  // it. A block written before it landed would be missing a required field.
  await waitFor(() => expect(editor).toHaveTextContent('"siteName"'))
})

it('says what each mode does, because the two do different things', async () => {
  preferJsonView('landing/hero')
  await renderRoute('/p/acme/content/landing/hero')
  await screen.findByRole('textbox', { name: 'Document content' })

  await userEvent.click(screen.getByRole('button', { name: 'Insert component…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Insert a component' })
  // A block is part of this document.
  expect(dialog).toHaveTextContent(/part of this document/)

  await userEvent.click(within(dialog).getByRole('tab', { name: 'Reference' }))
  // A reference is a pointer delivery resolves.
  expect(dialog).toHaveTextContent(/Delivery serves the document it points at/)
})
