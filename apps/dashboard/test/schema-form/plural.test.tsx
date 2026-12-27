import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LeafField } from '@/components/schema-form/leaf-field'
import { fx, hash } from '../msw/fixtures'
import { renderRoute, renderWithProviders } from '../render'
import { documentId, state } from '../msw/state'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type PluralSpec = Extract<LeafSpec, { kind: 'plural' }>

const user = userEvent.setup()

/** A plural field in `locale`, holding `initial`, with what it last wrote in `seen`. */
function renderField(
  spec: Pick<PluralSpec, 'kind' | 'placeholders'> & Partial<PluralSpec>,
  initial?: unknown,
  {
    locale = 'en-US',
    error,
    errorAt = () => undefined,
  }: {
    locale?: string
    error?: string
    errorAt?: (form: string) => string | undefined
  } = {},
) {
  const full: PluralSpec = {
    name: 'items',
    label: 'Items',
    required: false,
    translatable: true,
    ...spec,
  }
  const seen: { value: unknown } = { value: initial }
  function Harness() {
    const [value, setValue] = useState<unknown>(initial)
    seen.value = value
    return (
      <LeafField
        slug="acme"
        env="prod"
        defaultLocale="en-US"
        locale={locale}
        documentKey="pages/home"
        spec={full}
        value={value}
        onChange={setValue}
        error={error}
        errorBelow={errorAt}
      />
    )
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('a plural field', () => {
  it('draws one input per form of the locale being edited', () => {
    renderField({ kind: 'plural', placeholders: ['count'] }, {}, { locale: 'uk-UA' })
    expect(screen.getAllByRole('textbox').map((el) => el.getAttribute('aria-label'))).toEqual([
      'one · 1',
      'few · 2',
      'many · 5',
      'other · 1.5',
    ])
  })

  it('draws two for English', () => {
    renderField({ kind: 'plural', placeholders: ['count'] }, {}, { locale: 'en-US' })
    expect(screen.getAllByRole('textbox')).toHaveLength(2)
  })

  it('is one group named by the field, saying which placeholders each form holds', () => {
    renderField({ kind: 'plural', placeholders: ['count'] })
    const group = screen.getByRole('group', { name: 'Items' })
    expect(within(group).getAllByRole('textbox')).toHaveLength(2)
    expect(within(group).getByText('Write each form with {{ count }}.')).toBeVisible()
  })

  it('writes the forms it is given, and takes the field off once every one is empty', async () => {
    const { seen } = renderField({ kind: 'plural', placeholders: ['count'] })
    await user.type(screen.getByRole('textbox', { name: 'one · 1' }), '{{{{ count }} item')
    await user.type(screen.getByRole('textbox', { name: 'other · 2' }), '{{{{ count }} items')
    expect(seen.value).toEqual({ one: '{{ count }} item', other: '{{ count }} items' })

    await user.clear(screen.getByRole('textbox', { name: 'one · 1' }))
    expect(seen.value).toEqual({ other: '{{ count }} items' })
    await user.clear(screen.getByRole('textbox', { name: 'other · 2' }))
    expect(seen.value).toBeUndefined()
  })

  it('says under a form whose placeholders are wrong what it must hold', () => {
    renderField(
      { kind: 'plural', placeholders: ['count'] },
      { one: 'One item', other: '{{ count }} items' },
    )
    expect(screen.getByRole('textbox', { name: 'one · 1' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: 'other · 2' })).not.toHaveAttribute('aria-invalid')
    expect(screen.getAllByText('Use exactly these placeholders: {{ count }}.')).toHaveLength(1)
  })

  it('shows what the server said about one form under that form', () => {
    renderField(
      { kind: 'plural', placeholders: [] },
      { one: '', other: 'Items' },
      { errorAt: (form) => (form === 'one' ? 'Write this form as text.' : undefined) },
    )
    expect(screen.getByRole('textbox', { name: 'one · 1' })).toHaveAccessibleDescription(
      'Write this form as text.',
    )
  })

  it('keeps a form this locale does not take, and says which forms it does', async () => {
    // Copied from the default locale, say: English's `one` and `other` in a
    // Ukrainian row the API refuses as a whole.
    const { seen } = renderField(
      { kind: 'plural', placeholders: [] },
      { one: 'Item', other: 'Items', two: 'Pair' },
      { locale: 'uk-UA' },
    )
    expect(
      screen.getByText('Give exactly these forms for uk-UA: one, few, many, other.'),
    ).toBeVisible()
    const stray = screen.getByRole('textbox', { name: 'two' })
    expect(stray).toHaveValue('Pair')
    await user.clear(stray)
    expect(seen.value).toEqual({ one: 'Item', other: 'Items' })
  })
})

describe('a plural field in the editor', () => {
  const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

  function pageHasItems(content: unknown) {
    const schema = documentId('_schemas/page', 'en-US')
    state.documents.set(schema, {
      ...state.documents.get(schema)!,
      content: {
        type: 'object',
        title: 'Page',
        properties: {
          title: { type: 'string' },
          items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
        },
        additionalProperties: false,
        'x-quillet': { order: ['title', 'items'] },
      },
    })
    const id = documentId('landing/spring', 'en-US')
    const row = state.documents.get(id)!
    state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
  }

  it('puts the save’s refusal of one form under that form’s box', async () => {
    pageHasItems({ title: 'Spring sale', items: { one: '{{ count }} item', other: '' } })
    await renderRoute(SPRING)
    const other = await screen.findByRole('textbox', { name: 'other · 2' })

    await user.type(screen.getByRole('textbox', { name: 'title' }), '!')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(other).toHaveAccessibleDescription('Write this form as text.'))
    expect(screen.getByRole('textbox', { name: 'one · 1' })).not.toHaveAttribute('aria-invalid')
  })
})
