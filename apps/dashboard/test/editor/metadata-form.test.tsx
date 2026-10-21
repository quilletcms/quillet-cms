import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, type DocumentView } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { ApiError } from '@/api/errors'
import { qk } from '@/api/keys'
import { MetadataForm } from '@/components/editor/metadata-form'

const FORM_ID = 'document-metadata'

/**
 * The form and the button that submits it, which lives outside it — in the real
 * screen it is the page bar's Save, associated by `form=` (spec §9.2).
 *
 * With a query client, because the Schema select is a list of what this
 * environment holds: the schemas come from the API like everything else, and
 * the msw double is what says there are two of them.
 */
function renderForm(
  document: DocumentView,
  onSave: (values: unknown) => Promise<boolean>,
  onDirtyChange?: (dirty: boolean) => void,
  onBanner?: (message: string | null) => void,
) {
  return renderWithProviders(
    <>
      <MetadataForm
        slug="acme"
        env="main"
        defaultLocale="en-US"
        formId={FORM_ID}
        document={document}
        onSave={onSave}
        onDirtyChange={onDirtyChange}
        onBanner={onBanner}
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
        schema: null,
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

  // The folder's answer is the one the document is getting, so the option that
  // keeps it says which schema that is — "None" would be a lie about a
  // document delivery is already validating.
  it('names the schema the folder hands this document, and offers the others', async () => {
    renderForm(fx.documentView({ key: 'landing/hero' }), vi.fn())

    const select = screen.getByRole('combobox', { name: 'Schema' })
    expect(select).toHaveTextContent('Inherited from folder: hero')

    await userEvent.click(select)
    expect(await screen.findByRole('option', { name: 'cta' })).toBeInTheDocument()
  })

  it('binds the document to the schema that was chosen', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    renderForm(fx.documentView({ key: 'landing/hero', tags: [] }), onSave)

    await userEvent.click(screen.getByRole('combobox', { name: 'Schema' }))
    await userEvent.click(await screen.findByRole('option', { name: 'cta' }))
    await save()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ schema: 'cta' })),
    )
  })

  // Clearing a binding is not the same as having none: `null` is what hands the
  // question back to the folder, and the API resolves it per read. It cannot
  // say which schema that will be — the document's own answer is the one it
  // reports — so the option says what choosing it *does*.
  it('hands the binding back to the folder when the document’s own is cleared', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    renderForm(fx.documentView({ key: 'landing/hero', tags: [], schema: 'cta' }), onSave)

    expect(screen.getByRole('combobox', { name: 'Schema' })).toHaveTextContent('cta')
    await userEvent.click(screen.getByRole('combobox', { name: 'Schema' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Inherit from folder' }))
    await save()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ schema: null })),
    )
  })

  // A schema binds a KEY rather than one locale: a translation that names none
  // of its own is bound by the default locale's row, and until this label
  // existed the select read "None" for it — a translation the API was
  // validating, sanitising and reference-checking, told it had no component at
  // all. The locale is named because it is a row somebody can open.
  it('names the locale a translation inherits its binding from', () => {
    renderForm(
      fx.documentView({
        key: 'landing/spring',
        locale: 'de-DE',
        tags: [],
        schema: null,
        effectiveSchema: 'cta',
        schemaSource: 'key',
      }),
      vi.fn(),
    )

    expect(screen.getByRole('combobox', { name: 'Schema' })).toHaveTextContent(
      'Inherited from en-US: cta',
    )
  })

  // Clearing a binding is refused where nothing else is left to bind the
  // document (spec §8.5) — a body written under a component would otherwise be
  // stored and served exactly as it was sent. The sentence names the component
  // and what to do, and it belongs under the select that asked for it.
  it('puts the refusal to unbind the document under the Schema select', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save the document.', {
        schema: 'This document is bound to `cta`; delete it to write a body without one.',
      }),
    )
    renderForm(
      fx.documentView({ key: 'promo', tags: [], schema: 'cta', effectiveSchema: 'cta' }),
      onSave,
    )

    await userEvent.click(screen.getByRole('combobox', { name: 'Schema' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Inherit from folder' }))
    await save()

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ schema: null })),
    )
    const select = screen.getByRole('combobox', { name: 'Schema' })
    await waitFor(() => expect(select).toHaveAttribute('aria-invalid', 'true'))
    expect(select).toHaveAccessibleDescription(
      /This document is bound to `cta`; delete it to write a body without one\./,
    )
  })

  // Nothing to inherit and nothing bound: the option is the plain absence of a
  // schema, and promising a folder that has no answer would be a lie.
  it('offers plain None where no folder has an answer to inherit', () => {
    renderForm(fx.documentView({ key: 'promo', tags: [] }), vi.fn())

    expect(screen.getByRole('combobox', { name: 'Schema' })).toHaveTextContent('None')
  })

  // The one select on this form that can actually receive a server field error:
  // the API refuses an unknown schema name with `schema`. A message placed
  // under a control that is not marked is a message beside a control that still
  // looks fine.
  it('marks the Schema select when the server refuses the name it was given', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save the document.', {
        schema: 'No schema named cta.',
      }),
    )
    renderForm(fx.documentView({ key: 'landing/hero', tags: [], schema: 'cta' }), onSave)

    await userEvent.type(screen.getByLabelText('Title'), '!')
    await save()

    const select = screen.getByRole('combobox', { name: 'Schema' })
    await waitFor(() => expect(select).toHaveAttribute('aria-invalid', 'true'))
    expect(select).toHaveAccessibleDescription(/No schema named cta\./)
  })

  // A 320px aside is not where a person looks for "the save was refused", so
  // the page-level message is handed up to the editor's banner slot rather
  // than drawn here. Field messages stay under their inputs (spec §9.3).
  it('hands a page-level refusal to the caller rather than drawing it in the form', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(403, 'forbidden', 'This needs the editor role.', {}))
      .mockResolvedValueOnce(true)
    const onBanner = vi.fn()
    renderForm(fx.documentView({ key: 'docs/intro', type: 'md' }), onSave, undefined, onBanner)

    await userEvent.type(screen.getByLabelText('Title'), '!')
    await save()

    await waitFor(() => expect(onBanner).toHaveBeenLastCalledWith('This needs the editor role.'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('form-banner')).toBeNull()

    // The next attempt takes the message back before it starts.
    await save()
    await waitFor(() => expect(onBanner).toHaveBeenLastCalledWith(null))
  })

  it('keeps a field message under its field, and hands up only what has no field', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save the document.', {
        title: 'Keep the title under 200 characters.',
        folder: 'No such folder.',
      }),
    )
    const onBanner = vi.fn()
    renderForm(fx.documentView({ key: 'docs/intro', type: 'md' }), onSave, undefined, onBanner)

    await userEvent.type(screen.getByLabelText('Title'), '!')
    await save()

    const title = screen.getByLabelText('Title')
    await waitFor(() => expect(title).toHaveAttribute('aria-invalid', 'true'))
    expect(title).toHaveAccessibleDescription(/Keep the title under 200 characters\./)
    expect(onBanner).toHaveBeenLastCalledWith('No such folder.')
  })

  // A schema is not a document a schema describes. The API ignores a binding on
  // one, so the field is absent rather than present and ineffective.
  it('offers no schema for a schema document', () => {
    renderForm(
      fx.documentView({ key: '_schemas/hero', title: null, content: fx.heroSchema }),
      vi.fn(),
    )

    expect(screen.queryByRole('combobox', { name: 'Schema' })).not.toBeInTheDocument()
  })

  // Only a json body has fields a schema could describe, and the `PUT` says
  // nothing at all about a document that cannot have one.
  it('offers no schema for a Markdown document, and sends none', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    renderForm(
      fx.documentView({ key: 'docs/intro', type: 'md', tags: [], content: '# Intro' }),
      onSave,
    )

    expect(screen.queryByRole('combobox', { name: 'Schema' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Searchable' })).toBeInTheDocument()

    await save()
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    // No answer at all, rather than `null`: `null` would be "inherit", which is
    // an opinion about a field this document does not have.
    expect((onSave.mock.calls[0][0] as { schema?: unknown }).schema).toBeUndefined()
  })

  // A folder's settings are a body that *names* a schema for everything under
  // it; binding one to the settings themselves would validate the wrong thing.
  it('offers no schema for a folder’s own settings', () => {
    renderForm(
      fx.documentView({ key: 'landing/_index', title: null, content: { defaultSchema: 'hero' } }),
      vi.fn(),
    )

    expect(screen.queryByRole('combobox', { name: 'Schema' })).not.toBeInTheDocument()
  })

  // The listing is a list of *other* answers, so nothing about it is allowed to
  // take away the one the document already has. A schemas GET that fails must
  // not draw a bound document as an unbound one, and it is not something to
  // interrupt an edit with either: there is nothing to act on and nothing wrong
  // with the document.
  it('keeps a bound document bound, and quiet, when the schemas cannot be listed', async () => {
    server.use(
      http.get(
        '/api/v1/projects/:project/envs/:env/schemas',
        () => new HttpResponse(null, { status: 500 }),
      ),
    )
    const { queryClient } = renderForm(
      fx.documentView({ key: 'landing/hero', tags: [], schema: 'cta' }),
      vi.fn(),
    )

    await waitFor(() =>
      expect(queryClient.getQueryState(qk.schemas('acme', 'main'))?.status).toBe('error'),
    )

    const select = screen.getByRole('combobox', { name: 'Schema' })
    expect(select).toBeEnabled()
    expect(select).toHaveTextContent('cta')
    // Offered as a choice as well as shown, so the select can be opened and
    // closed on the binding it already has.
    await userEvent.click(select)
    expect(await screen.findByRole('option', { name: 'cta' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // Loading is not a reason to refuse the two answers that need no listing.
  it('opens on the inherit option while the schemas are still loading', async () => {
    server.use(http.get('/api/v1/projects/:project/envs/:env/schemas', () => new Promise(() => {})))
    renderForm(fx.documentView({ key: 'landing/hero', tags: [] }), vi.fn())

    const select = screen.getByRole('combobox', { name: 'Schema' })
    expect(select).toBeEnabled()

    await userEvent.click(select)
    const options = await screen.findAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent('Inherited from folder: hero')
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
