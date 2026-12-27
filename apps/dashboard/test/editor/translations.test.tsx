import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

const EN = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`
const DE = `/p/${fx.project.slug}/content/landing/spring?locale=de-DE`

/** The `page` component, with whatever properties the test is about. */
function pageIs(properties: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: { title: { type: 'string' }, ...properties },
      additionalProperties: false,
      'x-quillet': { order: ['title', ...Object.keys(properties)] },
      ...extra,
    },
  })
}

function documentHolds(locale: string, content: unknown) {
  const id = documentId('landing/spring', locale)
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

/** A string property the component shares across locales (§5). */
const SHARED_SKU = { type: 'string', 'x-quillet': { translatable: false } }

describe('a field the component shares across locales', () => {
  it('is drawn in the default locale', async () => {
    pageIs({ sku: SHARED_SKU })
    documentHolds('en-US', { title: 'Spring sale', sku: 'A1' })
    await renderRoute(EN)

    expect(await screen.findByLabelText('sku')).toHaveValue('A1')
    expect(screen.queryByText('Shared across locales.')).toBeNull()
  })

  it('is not drawn on a translation, and says why', async () => {
    pageIs({ sku: SHARED_SKU })
    documentHolds('en-US', { title: 'Spring sale', sku: 'A1' })
    documentHolds('de-DE', { title: 'Frühjahrsangebot' })
    await renderRoute(DE)

    await screen.findByLabelText('title')
    expect(screen.queryByLabelText('sku')).toBeNull()
    expect(screen.getByText('Shared across locales.')).toBeInTheDocument()
  })

  it('collapses a group that holds nothing but shared fields', async () => {
    pageIs({
      meta: {
        type: 'object',
        properties: { sku: SHARED_SKU },
        'x-quillet': { order: ['sku'] },
      },
    })
    documentHolds('en-US', { title: 'Spring sale', meta: { sku: 'A1' } })
    documentHolds('de-DE', { title: 'Frühjahrsangebot' })
    await renderRoute(DE)

    const group = await screen.findByRole('group', { name: 'meta' })
    expect(within(group).getByText('Shared across locales.')).toBeInTheDocument()
    expect(within(group).queryByLabelText('sku')).toBeNull()
  })

  it('does not list a shared field in the inherited panel', async () => {
    pageIs({ sku: SHARED_SKU, strap: { type: 'string' } })
    documentHolds('en-US', { title: 'Spring sale', sku: 'A1', strap: 'Everything must go' })
    documentHolds('de-DE', { title: 'Frühjahrsangebot' })
    await renderRoute(DE)

    const panel = await screen.findByRole('region', { name: 'Inherited fields' })
    // `strap` is untranslated and belongs on the list; `sku` is not
    // untranslated, it is somebody else's field.
    expect(within(panel).getByText('strap')).toBeInTheDocument()
    expect(within(panel).queryByText('sku')).toBeNull()
  })

  it('takes the base’s value at a shared path when checking a translation', async () => {
    // `sku` is required and shared; the de body does not hold it and must not
    // be reported as missing, because the merge takes it from en-US (§5).
    pageIs({ sku: SHARED_SKU }, { required: ['title', 'sku'] })
    documentHolds('en-US', { title: 'Spring sale', sku: 'A1' })
    documentHolds('de-DE', { title: 'Frühjahrsangebot' })
    await renderRoute(DE)

    await screen.findByLabelText('title')
    expect(screen.queryByText(/Missing `sku`/)).toBeNull()
  })

  it('places the API’s shared-field refusal where the reader will find it', async () => {
    const user = userEvent.setup()
    pageIs({ sku: SHARED_SKU })
    documentHolds('en-US', { title: 'Spring sale', sku: 'A1' })
    documentHolds('de-DE', { title: 'Frühjahrsangebot', sku: 'A2' })
    await renderRoute(DE)

    await user.type(await screen.findByLabelText('title'), '!')
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: {
                'content.sku': 'This field is shared across locales; edit it in `en-US`.',
              },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // There is no control to put it under — the field is not drawn here — so it
    // goes in the list of problems the form cannot place, named by its path.
    expect(
      await screen.findByText(/This field is shared across locales; edit it in `en-US`\./),
    ).toBeInTheDocument()
  })

  it('still draws a shared field inside a block list, whatever the flag says', async () => {
    // v1 merges an array as a whole, so a translated `sections` is the
    // translation's array, blocks and all — a field hidden inside one would be
    // a field the translation then cannot fill in.
    const id = documentId('_schemas/hero', 'en-US')
    state.documents.set(id, {
      ...state.documents.get(id)!,
      content: {
        type: 'object',
        title: 'Hero',
        properties: { headline: { type: 'string' }, sku: SHARED_SKU },
        additionalProperties: false,
        'x-quillet': { order: ['headline', 'sku'] },
      },
    })
    pageIs({ sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } })
    documentHolds('en-US', { title: 'Spring sale' })
    documentHolds('de-DE', {
      title: 'Frühjahrsangebot',
      sections: [{ _component: 'hero', headline: 'x', sku: 'A1' }],
    })
    await renderRoute(DE)

    const block = await screen.findByRole('group', { name: 'Hero, block 1 of 1' })
    expect(within(block).getByLabelText('sku')).toBeInTheDocument()
  })
})

describe('a field with a default', () => {
  it('shows the default as the field’s value on a body that does not hold it, marked unsaved', async () => {
    pageIs({ tone: { type: 'string', enum: ['calm', 'loud'], default: 'calm' } })
    documentHolds('en-US', { title: 'Spring sale' })
    await renderRoute(EN)

    expect(await screen.findByRole('combobox', { name: 'tone' })).toHaveTextContent('calm')
    expect(screen.getByText('Not saved yet')).toBeInTheDocument()
  })

  it('says nothing about a field the body does hold', async () => {
    pageIs({ tone: { type: 'string', enum: ['calm', 'loud'], default: 'calm' } })
    documentHolds('en-US', { title: 'Spring sale', tone: 'loud' })
    await renderRoute(EN)

    expect(await screen.findByRole('combobox', { name: 'tone' })).toHaveTextContent('loud')
    expect(screen.queryByText('Not saved yet')).toBeNull()
  })

  it('does not write the default into the body by showing it', async () => {
    const user = userEvent.setup()
    pageIs({ tone: { type: 'string', enum: ['calm', 'loud'], default: 'calm' } })
    documentHolds('en-US', { title: 'Spring sale' })
    await renderRoute(EN)

    // Delivery serves a body as stored and applies no defaults (§3.6), so a
    // form that quietly saved one would be a form that changed the document.
    await user.type(await screen.findByLabelText('title'), '!')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        state.documents.get(documentId('landing/spring', 'en-US'))!.content,
      ).not.toHaveProperty('tone'),
    )
  })
})

/** A plural property, whose forms are the locale's and fall back whole. */
const PLURAL_ITEMS = { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } }

describe('a plural field on a translation', () => {
  it('is listed once in the inherited panel while the translation has not supplied it', async () => {
    pageIs({ items: PLURAL_ITEMS })
    documentHolds('en-US', {
      title: 'Spring sale',
      items: { one: '{{ count }} item', other: '{{ count }} items' },
    })
    documentHolds('de-DE', { title: 'Frühjahrsangebot' })
    await renderRoute(DE)

    const panel = await screen.findByRole('region', { name: 'Inherited fields' })
    expect(within(panel).getByRole('button', { name: 'items' })).toBeInTheDocument()
    expect(within(panel).queryByText(/^items\./)).toBeNull()
  })

  it('is the translation’s own once it holds any form, whichever forms the default has', async () => {
    pageIs({ items: PLURAL_ITEMS })
    documentHolds('en-US', {
      title: 'Spring sale',
      items: { one: '{{ count }} item', other: '{{ count }} items' },
    })
    documentHolds('de-DE', { title: 'Frühjahrsangebot', items: { other: '{{ count }} Artikel' } })
    await renderRoute(DE)

    // Drawn in German's forms, and the one form it holds is its own.
    const group = await screen.findByRole('group', { name: 'items' })
    expect(within(group).getByRole('textbox', { name: 'other · 2' })).toHaveValue(
      '{{ count }} Artikel',
    )
    expect(within(group).getByRole('textbox', { name: 'one · 1' })).toHaveValue('')
    expect(screen.getByText('Nothing inherited from en-US')).toBeInTheDocument()
  })
})
