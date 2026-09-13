import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../render'
import { state } from '../msw/state'
import { SchemaForm } from '@/components/schema-form/schema-form'
import { analyseSchema } from '@/lib/schema-form/simple-schema'
import { sharedPathsOf } from '@/lib/shared-paths'
import type { Problem } from '@/lib/json-schema-problems'

/** A schema with one property of every kind a form can draw. */
const EVERYTHING = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string', 'x-quillet': { widget: 'textarea', label: 'Summary' } },
    tone: { type: 'string', enum: ['warm', 'plain'] },
    weight: { type: 'number' },
    order: { type: 'integer' },
    featured: { type: 'boolean' },
    tags: { type: 'array', items: { type: 'string' } },
    hero: {
      type: 'object',
      title: 'Hero',
      properties: { alt: { type: 'string' }, wide: { type: 'boolean' } },
    },
    target: { type: 'object', 'x-quillet': { ref: '*', label: 'Target' } },
    cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } },
  },
  required: ['title'],
}

type Content = Record<string, unknown>

/**
 * The form over a body that something else owns — which is the arrangement the
 * editor is in: the draft holds the JSON, the form draws it and hands every
 * edit straight back. `seen.content` is that body, so a test can ask what the
 * document would be saved as rather than what the inputs happen to show.
 */
function renderForm(
  schema: unknown,
  content: Content = {},
  problems: Problem[] = [],
  refs: Record<string, unknown> = {},
  /** Which locale is being edited, for a test about a shared field (§5). */
  locale = 'en-US',
) {
  const analysis = analyseSchema(schema, refs)
  if (analysis.simple !== true) throw new Error('not a simple schema')
  const fields = analysis.fields
  const seen = { content }

  function Harness() {
    const [value, setValue] = useState<Content>(content)
    seen.content = value
    return (
      <SchemaForm
        slug="acme"
        env="main"
        defaultLocale="en-US"
        documentKey="pages/home"
        fields={fields}
        locale={locale}
        sharedPaths={sharedPathsOf(schema, refs)}
        value={value}
        onChange={setValue}
        problems={problems}
      />
    )
  }

  // With a query client, because one of the controls is a reference picker and
  // the documents it offers come from the API like everything else.
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('a form generated from a simple schema', () => {
  it('draws a control for every kind the schema can hold', async () => {
    renderForm(EVERYTHING)

    // The name is the field's own and nothing else: the required marker is
    // beside the label rather than inside it, and `aria-required` is what a
    // screen reader is told.
    expect(screen.getByRole('textbox', { name: 'title' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Summary' }).tagName).toBe('TEXTAREA')
    expect(screen.getByRole('combobox', { name: 'tone' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'weight' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'order' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'featured' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'tags' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Hero' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Target' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Cover' })).toBeInTheDocument()
  })

  it('shows what the body already holds', () => {
    renderForm(EVERYTHING, {
      title: 'Hello',
      featured: true,
      order: 3,
      tags: ['one'],
      hero: { alt: 'A photo' },
      target: { $ref: 'landing/cta' },
    })

    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue('Hello')
    expect(screen.getByRole('checkbox', { name: 'featured' })).toBeChecked()
    expect(screen.getByRole('spinbutton', { name: 'order' })).toHaveValue(3)
    expect(screen.getByText('one')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'alt' })).toHaveValue('A photo')
    // The key itself, because this environment holds no such document to name.
    expect(screen.getByRole('combobox', { name: 'Target' })).toHaveValue('landing/cta')
  })

  it('writes every edit back into the body it was given', async () => {
    const { seen } = renderForm(EVERYTHING, { keep: 'me' })

    await userEvent.type(screen.getByRole('textbox', { name: 'title' }), 'Hi')
    await userEvent.click(screen.getByRole('checkbox', { name: 'featured' }))
    await userEvent.type(screen.getByRole('spinbutton', { name: 'order' }), '4')

    // And what the schema never mentioned is still there: the form edits a
    // body, it does not rebuild one.
    expect(seen.content).toEqual({ keep: 'me', title: 'Hi', featured: true, order: 4 })
  })

  it('holds on to unsaved work while the asset picker is open over it', async () => {
    // The picker is a dialog over a form somebody is half-way through, and the
    // form is a view of the draft rather than a copy of it: a trip through the
    // dialog must not cost an edit, whichever way the dialog closes.
    const { seen } = renderForm(EVERYTHING, { keep: 'me' })
    await userEvent.type(screen.getByRole('textbox', { name: 'title' }), 'Hi')

    const group = screen.getByRole('group', { name: 'Cover' })
    await userEvent.click(within(group).getByRole('button', { name: 'Choose an image' }))
    await screen.findByRole('dialog', { name: 'Choose an image' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(seen.content).toEqual({ keep: 'me', title: 'Hi' })

    await userEvent.click(within(group).getByRole('button', { name: 'Choose an image' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    expect(seen.content).toEqual({
      keep: 'me',
      title: 'Hi',
      cover: { $asset: state.assets[0].id },
    })
    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue('Hi')
  })

  it('takes a property off the body when its box is emptied, and never writes a zero', async () => {
    const { seen } = renderForm(EVERYTHING, { title: 'Hello', weight: 2 })

    await userEvent.clear(screen.getByRole('spinbutton', { name: 'weight' }))
    expect(seen.content).toEqual({ title: 'Hello' })

    await userEvent.clear(screen.getByRole('textbox', { name: 'title' }))
    expect(seen.content).toEqual({})
  })

  it('puts a problem under the field it is about', () => {
    renderForm(EVERYTHING, {}, [{ path: 'content.title', message: 'Missing `title`.' }])

    const box = screen.getByRole('textbox', { name: 'title' })
    expect(box).toHaveAttribute('aria-invalid', 'true')
    const describedBy = box.getAttribute('aria-describedby')!
    expect(document.getElementById(describedBy)).toHaveTextContent('Missing `title`.')
  })

  it('puts a problem about a field of a group under that field', () => {
    renderForm(EVERYTHING, {}, [{ path: 'content.hero.alt', message: 'Must be a string.' }])

    const group = screen.getByRole('group', { name: 'Hero' })
    expect(within(group).getByRole('textbox', { name: 'alt' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(group).toHaveTextContent('Must be a string.')
  })

  it('chooses a string from a closed list rather than typing it', async () => {
    const { seen } = renderForm(EVERYTHING)

    await userEvent.click(screen.getByRole('combobox', { name: 'tone' }))
    await userEvent.click(screen.getByRole('option', { name: 'warm' }))

    expect(seen.content).toEqual({ tone: 'warm' })
    expect(screen.getByRole('combobox', { name: 'tone' })).toHaveTextContent('warm')
  })
})

describe('a list of primitives', () => {
  it('adds on Enter and on the button, and takes one out again', async () => {
    const { seen } = renderForm(EVERYTHING)
    const box = screen.getByRole('textbox', { name: 'tags' })

    await userEvent.type(box, 'one{Enter}')
    expect(seen.content).toEqual({ tags: ['one'] })
    // The box is empty again, so the next value is typed rather than appended.
    expect(box).toHaveValue('')

    await userEvent.type(box, 'two')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(seen.content).toEqual({ tags: ['one', 'two'] })

    await userEvent.click(screen.getByRole('button', { name: 'Remove one' }))
    expect(seen.content).toEqual({ tags: ['two'] })

    // The last chip gone is the property gone: an empty list is not a value
    // somebody typed.
    await userEvent.click(screen.getByRole('button', { name: 'Remove two' }))
    expect(seen.content).toEqual({})
  })

  it('reorders with Alt and an arrow, keeps focus on the chip and says so', async () => {
    const { seen } = renderForm(EVERYTHING, { tags: ['one', 'two'] })

    const remove = screen.getByRole('button', { name: 'Remove two' })
    remove.focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(seen.content).toEqual({ tags: ['two', 'one'] })
    expect(screen.getByRole('button', { name: 'Remove two' })).toHaveFocus()
    expect(screen.getByText('two moved to position 1 of 2.')).toBeInTheDocument()

    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(seen.content).toEqual({ tags: ['one', 'two'] })
  })

  it('will not move the chip at the end of the list past it', async () => {
    const { seen } = renderForm(EVERYTHING, { tags: ['one', 'two'] })

    screen.getByRole('button', { name: 'Remove one' }).focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(seen.content).toEqual({ tags: ['one', 'two'] })
  })
})

describe('a group of fields', () => {
  it('is a fieldset with a legend, and its fields write into it', async () => {
    const { seen } = renderForm(EVERYTHING, { hero: { alt: 'A photo' } })

    const group = screen.getByRole('group', { name: 'Hero' })
    expect(group.tagName).toBe('FIELDSET')
    expect(within(group).getByText('Hero').tagName).toBe('LEGEND')

    await userEvent.click(within(group).getByRole('checkbox', { name: 'wide' }))
    expect(seen.content).toEqual({ hero: { alt: 'A photo', wide: true } })

    // Emptied out entirely, the group is a property the document no longer has.
    await userEvent.click(within(group).getByRole('checkbox', { name: 'wide' }))
    await userEvent.clear(within(group).getByRole('textbox', { name: 'alt' }))
    expect(seen.content).toEqual({ hero: { wide: false } })
  })
})

describe('a property a schema asked to be written as Markdown', () => {
  it('is the Markdown editor, inline in the form', async () => {
    const { seen } = renderForm({
      type: 'object',
      properties: { body: { type: 'string', 'x-quillet': { widget: 'markdown', label: 'Body' } } },
    })

    const editor = await screen.findByRole('textbox', { name: 'Body' })
    expect(editor).toBeInTheDocument()
    // The pane beside it, which is what makes it the Markdown editor rather
    // than a large box.
    expect(screen.getByRole('region', { name: 'Preview' })).toBeInTheDocument()

    await userEvent.type(editor, '# Hi')
    expect(seen.content).toEqual({ body: '# Hi' })
  })
})

/**
 * A component's fields are drawn where it is embedded (§4.1): the body is one
 * document, so a reader edits `cta.label` in the form rather than being sent to
 * the component that declares it.
 */
describe('an embedded component', () => {
  const CTA = {
    type: 'object',
    title: 'Call to action',
    properties: {
      label: { type: 'string' },
      badge: {
        type: 'object',
        title: 'Badge',
        properties: { text: { type: 'string' } },
      },
    },
  }
  const PAGE = { type: 'object', properties: { cta: { $ref: 'cta' } } }

  it('draws as a fieldset of its own fields, named by the property', () => {
    renderForm(PAGE, { cta: { label: 'Buy' } }, [], { cta: CTA })

    const group = screen.getByRole('group', { name: 'cta' })
    expect(within(group).getByRole('textbox', { name: 'label' })).toHaveValue('Buy')
  })

  it('writes an edit back at the property the component sits in', async () => {
    const { seen } = renderForm(PAGE, {}, [], { cta: CTA })

    await userEvent.type(screen.getByRole('textbox', { name: 'label' }), 'Buy')

    await waitFor(() => expect(seen.content).toEqual({ cta: { label: 'Buy' } }))
  })

  it('puts a problem about a field two levels down under that field', () => {
    // Not under the fieldset, and not in the list of problems with nowhere to
    // sit: the path names a box the form drew, and that is where it belongs.
    renderForm(
      PAGE,
      { cta: { badge: { text: 7 } } },
      [{ path: 'content.cta.badge.text', message: 'Must be a string.' }],
      { cta: CTA },
    )

    const badge = screen.getByRole('group', { name: 'Badge' })
    expect(within(badge).getByRole('textbox', { name: 'text' })).toHaveAccessibleDescription(
      /Must be a string\./,
    )
  })

  it('clears the property when the last field inside it is emptied', async () => {
    const { seen } = renderForm(PAGE, { cta: { label: 'Buy' } }, [], { cta: CTA })

    await userEvent.clear(screen.getByRole('textbox', { name: 'label' }))

    await waitFor(() => expect(seen.content).toEqual({}))
  })
})

/**
 * A link and a block list both stood as a named placeholder saying "edit this
 * in the JSON view" until this slice, because the form rule is a verdict about
 * the *schema* — whether the JSON is drawable at all — and one kind without a
 * control must not take the form away from the fields beside it. Both have
 * controls now, so what those two tests asserted has moved from the sentence to
 * the control that replaced it. Nothing on this form says it any more.
 */
describe('a link', () => {
  it('is drawn as a named field with a choice of what it points at', () => {
    renderForm({
      type: 'object',
      properties: {
        title: { type: 'string' },
        cta: { type: 'object', 'x-quillet': { widget: 'link', label: 'Call to action' } },
      },
    })

    expect(screen.getByRole('textbox', { name: 'title' })).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Call to action' })
    expect(within(group).getByRole('radio', { name: 'A web address' })).toBeInTheDocument()
    expect(within(group).getByLabelText('Address')).toBeInTheDocument()
    expect(screen.queryByText('Edit this field in the JSON view.')).toBeNull()
  })
})

describe('a block list', () => {
  it('is drawn as a named list with its own Add control', () => {
    renderForm(
      {
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } },
        },
      },
      {},
      [],
      { hero: { type: 'object', properties: { headline: { type: 'string' } } } },
    )

    expect(screen.getByRole('group', { name: 'sections' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add block' })).toBeInTheDocument()
    expect(screen.queryByText('Edit this field in the JSON view.')).toBeNull()
  })
})

/**
 * The builder badges a required field on its own row, and the form generated
 * from that same schema marked it nowhere — so the way to find out which
 * fields a page required was to be refused. The same badge, so the word and
 * its colour are the ones already read.
 */
describe('required fields in the generated form', () => {
  it('marks them, without taking the label’s name away', () => {
    renderForm(EVERYTHING)

    const title = screen.getByRole('textbox', { name: 'title' })
    expect(title).toHaveAttribute('aria-required', 'true')
    expect(screen.getAllByText('Required')).not.toHaveLength(0)

    // Optional fields say nothing: one badge, for the one required field.
    expect(screen.getAllByText('Required')).toHaveLength(1)
    expect(screen.getByRole('spinbutton', { name: 'weight' })).not.toHaveAttribute('aria-required')
  })
})
