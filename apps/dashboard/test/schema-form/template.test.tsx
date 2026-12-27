import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LeafField } from '@/components/schema-form/leaf-field'
import { fx, hash } from '../msw/fixtures'
import { renderRoute, renderWithProviders } from '../render'
import { documentId, state } from '../msw/state'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type TemplateSpec = Extract<LeafSpec, { kind: 'template' }>

const user = userEvent.setup()

/** A template field holding `initial`, with what it last wrote kept in `seen`. */
function renderField(
  spec: Pick<TemplateSpec, 'kind' | 'placeholders'> & Partial<TemplateSpec>,
  initial?: unknown,
  { error }: { error?: string } = {},
) {
  const full: TemplateSpec = {
    name: 'greeting',
    label: 'Greeting',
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
        locale="en-US"
        documentKey="pages/home"
        spec={full}
        value={value}
        onChange={setValue}
        error={error}
      />
    )
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('a template field', () => {
  it('inserts a placeholder at the caret', async () => {
    renderField({ kind: 'template', placeholders: ['name'] }, 'Hi ')
    await user.click(screen.getByRole('button', { name: '{{ name }}' }))
    expect(screen.getByRole('textbox')).toHaveValue('Hi {{ name }}')
  })

  it('says which placeholders are wrong before the save', () => {
    renderField({ kind: 'template', placeholders: ['name'] }, 'Hi')
    expect(screen.getByText('Use exactly these placeholders: {{ name }}.')).toBeVisible()
  })

  it('inserts where the caret is, over what is selected, and keeps the caret after it', async () => {
    const { seen } = renderField(
      { kind: 'template', placeholders: ['name', 'count'] },
      'Hi there, you have new messages',
    )
    const box = screen.getByRole<HTMLTextAreaElement>('textbox')
    // "there" selected.
    box.focus()
    box.setSelectionRange(3, 8)
    await user.click(screen.getByRole('button', { name: '{{ name }}' }))
    expect(seen.value).toBe('Hi {{ name }}, you have new messages')
    expect(box).toHaveFocus()
    expect(box.selectionStart).toBe('Hi {{ name }}'.length)

    // "new" selected, after the caret came back.
    box.setSelectionRange(24, 27)
    await user.click(screen.getByRole('button', { name: '{{ count }}' }))
    expect(seen.value).toBe('Hi {{ name }}, you have {{ count }} messages')
  })

  it('says nothing about a text that holds exactly the declared ones', () => {
    renderField({ kind: 'template', placeholders: ['name', 'count'] }, '{{count}} for {{ name }}')
    expect(screen.queryByText(/Use exactly these placeholders/)).toBeNull()
    expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
  })

  it('says nothing about an empty field, which the schema answers for', () => {
    renderField({ kind: 'template', placeholders: ['name'] })
    expect(screen.queryByText(/Use exactly these placeholders/)).toBeNull()
  })

  it('reads an escaped brace as text', () => {
    renderField({ kind: 'template', placeholders: [] }, 'Write \\{{ name }} to greet')
    expect(screen.queryByText('This text takes no placeholders.')).toBeNull()
  })

  it('offers no button and says so where the field takes no placeholders', () => {
    renderField({ kind: 'template', placeholders: [] }, 'Hi {{ name }}')
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('This text takes no placeholders.')).toBeVisible()
  })

  it('shows what the server said in place of its own verdict, once', () => {
    renderField({ kind: 'template', placeholders: ['name'] }, 'Hi', {
      error: 'Use exactly these placeholders: {{ name }}.',
    })
    expect(screen.getAllByText('Use exactly these placeholders: {{ name }}.')).toHaveLength(1)
  })

  it('takes the field off the body once it is emptied', async () => {
    const { seen } = renderField({ kind: 'template', placeholders: ['name'] }, 'H')
    await user.clear(screen.getByRole('textbox'))
    expect(seen.value).toBeUndefined()
  })
})

describe('a template field in the editor', () => {
  const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

  /** The page schema with a template of at most 12 characters, holding `content`. */
  function pageHasGreeting(content: unknown) {
    const schema = documentId('_schemas/page', 'en-US')
    state.documents.set(schema, {
      ...state.documents.get(schema)!,
      content: {
        type: 'object',
        title: 'Page',
        properties: {
          title: { type: 'string' },
          greeting: {
            type: 'string',
            minLength: 1,
            maxLength: 12,
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          },
        },
        additionalProperties: false,
        'x-quillet': { order: ['title', 'greeting'] },
      },
    })
    const id = documentId('landing/spring', 'en-US')
    const row = state.documents.get(id)!
    state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
  }

  it('edits a text field and a template with a pattern in the form, and says a mismatch under each', async () => {
    const schema = documentId('_schemas/page', 'en-US')
    state.documents.set(schema, {
      ...state.documents.get(schema)!,
      content: {
        type: 'object',
        title: 'Page',
        properties: {
          title: { type: 'string', minLength: 1, pattern: '^[A-Z]' },
          greeting: {
            type: 'string',
            pattern: '^Hi',
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          },
        },
        additionalProperties: false,
        'x-quillet': { order: ['title', 'greeting'] },
      },
    })
    const content = { title: 'spring sale', greeting: 'Welcome back, {{ name }}' }
    const id = documentId('landing/spring', 'en-US')
    const row = state.documents.get(id)!
    state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))

    await renderRoute(SPRING)
    const title = await screen.findByRole('textbox', { name: 'title' })
    const greeting = screen.getByRole('textbox', { name: 'greeting' })
    expect(title).toHaveAccessibleDescription('Does not match the expected format.')
    expect(greeting).toHaveAccessibleDescription('Does not match the expected format.')

    await user.clear(title)
    await user.type(title, 'Spring sale')
    expect(title).not.toHaveAccessibleDescription('Does not match the expected format.')
  })

  it('says a length bound under the box, as a text field does', async () => {
    pageHasGreeting({ title: 'Spring sale', greeting: 'Welcome back, {{ name }}' })
    await renderRoute(SPRING)
    const box = await screen.findByRole('textbox', { name: 'greeting' })
    expect(box).toHaveAccessibleDescription('Use at most 12 characters.')
  })
})
