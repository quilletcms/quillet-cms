import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx, type DocumentView } from '../msw/fixtures'
import { MetadataForm } from '@/components/editor/metadata-form'

const FORM_ID = 'document-metadata'

/**
 * The form and the button that submits it, which lives outside it — in the real
 * screen it is the top bar's Save, associated by `form=` (spec §9.2).
 */
function renderForm(
  document: DocumentView,
  onSave: (values: unknown) => Promise<boolean>,
  onDirtyChange?: (dirty: boolean) => void,
) {
  return render(
    <>
      <MetadataForm
        formId={FORM_ID}
        document={document}
        onSave={onSave}
        onDirtyChange={onDirtyChange}
      />
      <button type="submit" form={FORM_ID}>
        Save
      </button>
    </>,
  )
}

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save' }))

describe('MetadataForm', () => {
  it('shows what the document says, and what its folder says about searching', () => {
    const document = fx.documentView({
      title: 'Hero',
      order: 3,
      tags: ['marketing'],
      searchable: true,
      searchableSource: 'folder',
    })
    renderForm(document, vi.fn())

    expect(screen.getByLabelText('Title')).toHaveValue('Hero')
    expect(screen.getByLabelText('Order')).toHaveValue('3')
    expect(screen.getByLabelText('Tags')).toHaveValue('marketing')
    // Inheriting is not the same as being on: the label has to say which one
    // this document is doing, and what it is inheriting.
    expect(screen.getByRole('combobox', { name: 'Searchable' })).toHaveTextContent(
      'Inherit (currently on from folder)',
    )
  })

  it('sends lowercase slugs, a number, and null for an inherited searchable', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    renderForm(fx.documentView({ title: 'Hero', order: 0, tags: [] }), onSave)

    await userEvent.type(screen.getByLabelText('Tags'), 'Marketing, Landing-Page')
    await userEvent.clear(screen.getByLabelText('Order'))
    await userEvent.type(screen.getByLabelText('Order'), '7')
    await userEvent.type(screen.getByLabelText('Message'), 'Reordered the hero')
    await save()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        title: 'Hero',
        order: 7,
        tags: ['marketing', 'landing-page'],
        searchable: null,
        message: 'Reordered the hero',
      }),
    )
  })

  it('pins searchable to the document when the person chooses On or Off', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    renderForm(fx.documentView({ title: null, tags: [] }), onSave)

    await userEvent.click(screen.getByRole('combobox', { name: 'Searchable' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Off' }))
    await save()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        // An empty title is `null`, not `''`: the API takes `null` to mean the
        // document has no title of its own.
        expect.objectContaining({ title: null, searchable: false, message: undefined }),
      ),
    )
  })

  // A note describes one change. Leaving it in the box after that change has
  // been made would attach it to the next one as well.
  it('clears the note and settles once a save has landed', async () => {
    const dirty: boolean[] = []
    renderForm(fx.documentView({ tags: [] }), vi.fn().mockResolvedValue(true), (next) =>
      dirty.push(next),
    )

    await userEvent.type(screen.getByLabelText('Message'), 'Tidied the tags')
    await save()

    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue(''))
    expect(dirty.at(-1)).toBe(false)
  })

  // Somebody else got there first. Nothing here is wrong, so nothing here is
  // reset: the edit is still unsaved, and still on screen to be saved again.
  it('keeps the edit, unsaved, when the save did not land', async () => {
    const dirty: boolean[] = []
    renderForm(
      fx.documentView({ title: 'Hero', tags: [] }),
      vi.fn().mockResolvedValue(false),
      (next) => dirty.push(next),
    )

    await userEvent.type(screen.getByLabelText('Title'), ' v2')
    await save()

    await waitFor(() => expect(dirty.at(-1)).toBe(true))
    expect(screen.getByLabelText('Title')).toHaveValue('Hero v2')
  })

  // `Number('')` is 0, and 0 is "first in this folder" — so an emptied box must
  // be a question, not a silent reordering of the document to the top.
  it('refuses an emptied order rather than quietly moving the document first', async () => {
    const onSave = vi.fn()
    renderForm(fx.documentView({ order: 3, tags: [] }), onSave)

    await userEvent.clear(screen.getByLabelText('Order'))
    await save()

    await waitFor(() =>
      expect(screen.getByLabelText('Order')).toHaveAccessibleDescription(/Use a whole number\./),
    )
    expect(onSave).not.toHaveBeenCalled()
  })

  it('refuses an order that is not a whole number', async () => {
    const onSave = vi.fn()
    renderForm(fx.documentView({ order: 3, tags: [] }), onSave)

    await userEvent.clear(screen.getByLabelText('Order'))
    await userEvent.type(screen.getByLabelText('Order'), '2.5')
    await save()

    await waitFor(() =>
      expect(screen.getByLabelText('Order')).toHaveAccessibleDescription(/Use a whole number\./),
    )
    expect(onSave).not.toHaveBeenCalled()
  })

  it('refuses a tag that is not a slug, under the field, without saving', async () => {
    const onSave = vi.fn()
    renderForm(fx.documentView({ tags: [] }), onSave)

    await userEvent.type(screen.getByLabelText('Tags'), 'Hero Copy')
    await save()

    await waitFor(() =>
      expect(screen.getByLabelText('Tags')).toHaveAccessibleDescription(/lowercase/i),
    )
    expect(onSave).not.toHaveBeenCalled()
  })
})
