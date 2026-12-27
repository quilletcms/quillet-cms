import { describe, expect, it } from 'vitest'
import { screen, waitFor, within, type within as Within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { PLURAL_TRANSLATES_EACH_LOCALE } from '@/components/builder/model'
import { CODE_LANGUAGES } from '@/lib/schema-builder'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'
import { builderPath, give, HERO } from './world'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'

/** Every setting any type offers, so "exactly its own" can be checked. */
const EVERY_SETTING = [
  'Min length',
  'Max length',
  'Minimum',
  'Maximum',
  'Language',
  'Options',
  'Accept',
  'Largest file (MB)',
  'Target',
  'Allowed components',
  'Items',
  'Minimum items',
  'Maximum items',
  'Values must be different',
  'Placeholders',
  'Default',
]

/** The builder open on `hero`, with one field expanded. */
async function openField(name: string) {
  give('hero', HERO)
  const user = userEvent.setup()
  await renderRoute(builderPath('hero'))
  const row = await screen.findByRole('listitem', { name: new RegExp(`^${name}`) })
  await user.click(within(row).getByRole('button', { name: `Edit ${name}` }))
  return { user, row }
}

/** Switches the open field to another type, through the select somebody uses. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  scope: ReturnType<typeof Within>,
  label: string,
  option: string,
) {
  await user.click(scope.getByRole('combobox', { name: label }))
  await user.click(screen.getByRole('option', { name: option }))
}

describe('a field’s settings', () => {
  it('offers the six settings every field has', async () => {
    const { row } = await openField('headline')
    const field = within(row)

    expect(field.getByLabelText('Name')).toHaveValue('headline')
    expect(field.getByLabelText('Label')).toBeInTheDocument()
    expect(field.getByLabelText('Help')).toBeInTheDocument()
    expect(field.getByRole('combobox', { name: 'Type' })).toBeInTheDocument()
    expect(field.getByRole('checkbox', { name: 'Required' })).toBeChecked()
    expect(field.getByRole('checkbox', { name: 'Translatable' })).toBeChecked()
  })

  it('groups the type select as §3.4 groups it', async () => {
    const { user, row } = await openField('headline')

    await user.click(within(row).getByRole('combobox', { name: 'Type' }))
    for (const group of ['Text', 'Values', 'Media', 'Links', 'Structure']) {
      expect(screen.getByRole('group', { name: group })).toBeInTheDocument()
    }
    expect(screen.getByRole('option', { name: 'Block list' })).toBeInTheDocument()
  })

  it.each([
    // `Headline` is *accepted*: §3.4's grammar is `^[a-zA-Z][a-zA-Z0-9_]*$`,
    // so the refusal the brief asserted is a rule nobody wrote. A `$`-led name
    // is the case that matters — a property called `$asset` would make every
    // instance's body an asset pointer.
    ['$asset', 'Use letters, numbers and underscores, starting with a letter.'],
    ['_component', '`_component` is reserved.'],
    ['image', 'Another field is already called `image`.'],
  ])('refuses the name %s under the box', async (name, message) => {
    const { user, row } = await openField('headline')
    const box = within(row).getByLabelText('Name')

    await user.clear(box)
    await user.type(box, name)

    expect(within(row).getByText(message)).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-invalid', 'true')
  })

  it('accepts a capital, which the grammar allows', async () => {
    const { user, row } = await openField('headline')
    const box = within(row).getByLabelText('Name')

    await user.clear(box)
    await user.type(box, 'Headline')

    expect(box).not.toHaveAttribute('aria-invalid')
  })

  it('keeps what carries over when the type changes, and drops what does not', async () => {
    const { user, row } = await openField('headline')

    await user.type(within(row).getByLabelText('Label'), 'Headline')
    await user.type(within(row).getByLabelText('Max length'), '80')
    await choose(user, within(row), 'Type', 'Select')

    expect(within(row).getByLabelText('Label')).toHaveValue('Headline')
    expect(within(row).getByRole('checkbox', { name: 'Required' })).toBeChecked()
    expect(within(row).queryByLabelText('Max length')).toBeNull()
    expect(within(row).getByRole('button', { name: 'Add option' })).toBeInTheDocument()
  })

  it.each([
    ['Text', ['Min length', 'Max length', 'Default']],
    ['Long text', ['Min length', 'Max length', 'Default']],
    ['Markdown', ['Min length', 'Max length', 'Default']],
    ['Rich text', ['Max length']],
    ['Code', ['Language', 'Max length', 'Default']],
    ['Text with placeholders', ['Min length', 'Max length', 'Placeholders', 'Default']],
    ['Plural text', ['Placeholders']],
    ['Number', ['Minimum', 'Maximum', 'Default']],
    ['Integer', ['Minimum', 'Maximum', 'Default']],
    ['Boolean', ['Default']],
    ['Select', ['Options', 'Default']],
    ['Date', ['Default']],
    ['URL', ['Default']],
    ['Image', ['Accept', 'Largest file (MB)']],
    ['Link', []],
    ['Reference', ['Target']],
    ['List', ['Items', 'Minimum items', 'Maximum items', 'Values must be different', 'Default']],
    ['Component', ['Target']],
    ['Block list', ['Allowed components', 'Minimum items', 'Maximum items']],
  ])('offers %s exactly its own settings', async (type, expected) => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', type)

    for (const setting of EVERY_SETTING) {
      const present = within(row).queryByLabelText(setting) !== null
      expect({ setting, present }).toEqual({ setting, present: expected.includes(setting) })
    }
  })

  it.each([
    'Plural text',
    'Image',
    'Video',
    'File',
    'Link',
    'Reference',
    'Group',
    'Component',
    'Block list',
  ])('offers no default for %s', async (type) => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', type)

    expect(within(row).queryByLabelText('Default')).toBeNull()
  })

  it('offers the thirteen languages and nothing else', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Code')
    await user.click(within(row).getByRole('combobox', { name: 'Language' }))

    expect(screen.getAllByRole('option')).toHaveLength(CODE_LANGUAGES.length)
    expect(CODE_LANGUAGES).toHaveLength(13)
    // Named, not keyed: the form beside this one says "Shell" over the same
    // field, and this select used to say `shell`.
    expect(screen.getByRole('option', { name: 'Shell' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'JavaScript' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'javascript' })).toBeNull()
  })

  it('refuses a minimum above the maximum, on the minimum', async () => {
    const { user, row } = await openField('headline')

    await user.type(within(row).getByLabelText('Max length'), '10')
    await user.type(within(row).getByLabelText('Min length'), '20')

    expect(within(row).getByText('Use a minimum no greater than the maximum.')).toBeInTheDocument()
    expect(within(row).getByLabelText('Min length')).toHaveAttribute('aria-invalid', 'true')
  })

  it('refuses a default outside the field’s own rules', async () => {
    const { user, row } = await openField('headline')

    await user.type(within(row).getByLabelText('Max length'), '3')
    await user.type(within(row).getByLabelText('Default'), 'toolong')

    expect(
      await within(row).findByText("The default must satisfy the field's own rules."),
    ).toBeInTheDocument()
  })

  it('uses the field’s own control for its default', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Boolean')
    expect(within(row).getByRole('checkbox', { name: 'Default' })).toBeInTheDocument()

    await choose(user, within(row), 'Type', 'Date')
    expect(within(row).getByLabelText('Default')).toHaveAttribute('type', 'date')
  })

  it('manages a select’s options: add, remove, reorder, and the two refusals', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Select')

    expect(within(row).getByText('Add at least one option.')).toBeInTheDocument()

    await user.type(within(row).getByLabelText('Options'), 'a')
    await user.click(within(row).getByRole('button', { name: 'Add option' }))
    await user.type(within(row).getByLabelText('Options'), 'a')
    await user.click(within(row).getByRole('button', { name: 'Add option' }))

    expect(within(row).getByText('Options must be different: `a` is repeated.')).toBeInTheDocument()

    within(row).getAllByRole('button', { name: 'Move a' })[0].focus()
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(within(row).getByText('a moved to position 2 of 2.')).toBeInTheDocument()

    await user.click(within(row).getAllByRole('button', { name: 'Remove a' })[0])
    expect(within(row).getAllByRole('button', { name: 'Move a' })).toHaveLength(1)
  })

  it('takes a template’s placeholders one name at a time, refusing what the API refuses', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Text with placeholders')
    const box = within(row).getByLabelText('Placeholders')
    const add = within(row).getByRole('button', { name: 'Add placeholder' })

    await user.type(box, 'user.name')
    await user.click(add)
    expect(within(row).getByRole('button', { name: 'Move user.name' })).toBeInTheDocument()
    expect(box).toHaveValue('')

    for (const bad of ['two words', '1st', 'a'.repeat(65)]) {
      await user.clear(box)
      await user.type(box, bad)
      await user.click(add)
      expect(
        within(row).getByText('A placeholder is a name such as count or user.name.'),
      ).toBeInTheDocument()
      // Refused, not added: the box keeps what was typed so it can be fixed.
      expect(box).toHaveValue(bad)
      expect(within(row).queryByRole('button', { name: `Move ${bad}` })).toBeNull()
    }

    await user.clear(box)
    await user.type(box, 'user.name{Enter}')
    expect(within(row).getByText('"user.name" is listed twice.')).toBeInTheDocument()
    expect(within(row).getAllByRole('button', { name: 'Move user.name' })).toHaveLength(1)

    await user.clear(box)
    expect(within(row).queryByText('"user.name" is listed twice.')).toBeNull()
  })

  it('refuses a twenty-first placeholder', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Plural text')
    const box = within(row).getByLabelText('Placeholders')
    for (let index = 0; index < 20; index++) await user.type(box, `n${index}{Enter}`)

    expect(within(row).getAllByRole('button', { name: /^Move n/ })).toHaveLength(20)
    expect(within(row).queryByText('List at most 20 placeholders.')).toBeNull()

    await user.type(box, 'more{Enter}')
    expect(within(row).getByText('List at most 20 placeholders.')).toBeInTheDocument()
    expect(within(row).getAllByRole('button', { name: /^Move (n\d+|more)$/ })).toHaveLength(20)
  })

  it('clears a refusal once the refused name is added after all', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Plural text')
    const box = within(row).getByLabelText('Placeholders')
    const add = within(row).getByRole('button', { name: 'Add placeholder' })
    for (let index = 0; index < 20; index++) await user.type(box, `n${index}{Enter}`)
    await user.type(box, 'more')
    await user.click(add)
    expect(within(row).getByText('List at most 20 placeholders.')).toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'Remove n0' }))
    await user.click(add)
    expect(within(row).getByRole('button', { name: 'Move more' })).toBeInTheDocument()
    expect(within(row).queryByText('List at most 20 placeholders.')).toBeNull()
  })

  it('clears a refusal when a chip is removed', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Text with placeholders')
    const box = within(row).getByLabelText('Placeholders')
    await user.type(box, 'x{Enter}')
    await user.type(box, 'x{Enter}')
    expect(within(row).getByText('"x" is listed twice.')).toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'Remove x' }))
    expect(within(row).queryByText('"x" is listed twice.')).toBeNull()
    await user.click(within(row).getByRole('button', { name: 'Add placeholder' }))
    expect(within(row).getAllByRole('button', { name: 'Move x' })).toHaveLength(1)
  })

  it('keeps the placeholders when a template becomes a plural, and back', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Text with placeholders')
    await user.type(within(row).getByLabelText('Placeholders'), 'count{Enter}')
    await user.type(within(row).getByLabelText('Placeholders'), 'user.name{Enter}')

    await choose(user, within(row), 'Type', 'Plural text')
    const chips = /^Move (count|user\.name)$/
    const names = () =>
      within(row)
        .queryAllByRole('button', { name: chips })
        .map((chip) => chip.textContent)
    expect(names()).toEqual(['count', 'user.name'])

    await choose(user, within(row), 'Type', 'Text with placeholders')
    expect(names()).toEqual(['count', 'user.name'])

    // Not to a type that has no such list.
    await choose(user, within(row), 'Type', 'Text')
    await choose(user, within(row), 'Type', 'Plural text')
    expect(names()).toEqual([])
  })

  it('holds a template’s default to its placeholders before the save', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Text with placeholders')
    await user.type(within(row).getByLabelText('Placeholders'), 'name{Enter}')

    const seed = within(row).getByLabelText('Default')
    await user.type(seed, 'Hello')
    expect(within(row).getByText('Use exactly these placeholders: {{ name }}.')).toBeInTheDocument()
    expect(seed).toHaveAttribute('aria-invalid', 'true')

    await user.type(seed, ', {{{{ name }}')
    expect(within(row).queryByText('Use exactly these placeholders: {{ name }}.')).toBeNull()
  })

  it('offers the library as a component target, this component excluded', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Component')
    await user.click(within(row).getByRole('combobox', { name: 'Target' }))

    const options = screen.getAllByRole('option').map((option) => option.textContent ?? '')
    expect(options).toContain('cta')
    expect(options.some((option) => option.startsWith('Hero'))).toBe(false)
    expect(options).not.toContain('Any component')
  })

  it('still names a target whose component is gone', async () => {
    // The library no longer holds `ghost`, and the trigger used to fall back
    // to its placeholder: a control saying the field is empty about a field
    // that is not. The API refuses the `$ref` and the message lands here, so
    // the one thing this control must not do is hide what it is about.
    give('hero', { ...HERO, properties: { ...HERO.properties, cta: { $ref: 'ghost' } } })
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^cta/ })
    await user.click(within(row).getByRole('button', { name: 'Edit cta' }))

    expect(within(row).getByRole('combobox', { name: 'Target' })).toHaveTextContent('ghost')
  })

  it('offers this component as a reference target, and Any component first', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Reference')
    await user.click(within(row).getByRole('combobox', { name: 'Target' }))

    const options = screen.getAllByRole('option').map((option) => option.textContent ?? '')
    expect(options[0]).toBe('Any component')
    expect(options.some((option) => option.startsWith('Hero'))).toBe(true)
  })

  it('takes allowed components for a block list, and says so while there are none', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Block list')
    expect(within(row).getByText('Choose at least one component.')).toBeInTheDocument()

    await choose(user, within(row), 'Allowed components', 'cta')
    expect(within(row).getByRole('button', { name: 'Remove cta' })).toBeInTheDocument()
    expect(within(row).queryByText('Choose at least one component.')).toBeNull()
  })

  it('says a block’s translatable flag is inert rather than offering one', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Block list')

    expect(within(row).queryByRole('checkbox', { name: 'Translatable' })).toBeNull()
    expect(
      within(row).getByText('Inside a block list, blocks are translated whole.'),
    ).toBeInTheDocument()
  })

  it.each(['Text', 'Text with placeholders', 'Group'])(
    'offers %s a translatable flag',
    async (type) => {
      const { user, row } = await openField('headline')

      await choose(user, within(row), 'Type', type)

      expect(within(row).getByRole('checkbox', { name: 'Translatable' })).toBeInTheDocument()
    },
  )

  it('offers a plural no translatable flag, since its forms are each locale’s own', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Plural text')

    expect(within(row).queryByRole('checkbox', { name: 'Translatable' })).toBeNull()
    expect(within(row).getByText(PLURAL_TRANSLATES_EACH_LOCALE)).toBeInTheDocument()
  })

  it('makes a shared field translatable when it becomes a plural', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^sku/ })
    await user.click(within(row).getByRole('button', { name: 'Edit sku' }))

    await choose(user, within(row), 'Type', 'Plural text')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        (
          state.documents.get('_schemas/hero@en-US')!.content as {
            properties: Record<string, unknown>
          }
        ).properties.sku,
      ).toEqual({ type: 'object', 'x-quillet': { widget: 'plural' } }),
    )
  })

  it('puts the server’s refusal of a shared plural on its row', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: {
              'content.properties.items.x-quillet.translatable':
                'A plural field is written in each locale: remove translatable.',
              'content.properties.meta.properties.seats.x-quillet.widget':
                'A plural field cannot sit inside a field that is not translatable.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    // Written by hand: the builder offers no way to mark a plural shared.
    give('hero', {
      ...HERO,
      properties: {
        ...HERO.properties,
        items: { type: 'object', 'x-quillet': { widget: 'plural', translatable: false } },
        meta: {
          type: 'object',
          'x-quillet': { translatable: false },
          properties: { seats: { type: 'object', 'x-quillet': { widget: 'plural' } } },
          additionalProperties: false,
        },
      },
      'x-quillet': { ...HERO['x-quillet'], order: [...HERO['x-quillet'].order, 'items', 'meta'] },
    })
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const items = await screen.findByRole('listitem', { name: /^items/ })
    expect(
      await within(items).findByText(
        'A plural field is written in each locale: remove translatable.',
      ),
    ).toBeInTheDocument()
    const seats = screen.getByRole('listitem', { name: /^seats/ })
    expect(
      within(seats).getByText('A plural field cannot sit inside a field that is not translatable.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/ — A plural field/)).toBeNull()
  })

  it('offers an embedded component neither a label, a help nor a translatable flag', async () => {
    const { user, row } = await openField('headline')

    // §3.5 gives the whole emission as `{ "$ref": "<name>" }`, so all three
    // would be controls that silently throw away what was typed.
    await choose(user, within(row), 'Type', 'Component')

    expect(within(row).queryByLabelText('Label')).toBeNull()
    expect(within(row).queryByLabelText('Help')).toBeNull()
    expect(within(row).queryByRole('checkbox', { name: 'Translatable' })).toBeNull()
    expect(
      within(row).getByText("The embedded component's own fields decide what is translated."),
    ).toBeInTheDocument()
  })

  it('offers a group only leaf types for its own fields', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Group')
    await user.click(within(row).getByRole('button', { name: 'Add field' }))
    const sub = within(row).getAllByRole('listitem').at(-1)!
    await user.click(within(sub).getByRole('combobox', { name: 'Type' }))

    for (const absent of ['Group', 'Component', 'Block list']) {
      expect(screen.queryByRole('option', { name: absent })).toBeNull()
    }
    expect(screen.getByRole('option', { name: 'Text' })).toBeInTheDocument()
  })

  it('puts the server’s refusal of a field under that field’s control', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: {
              'content.properties.headline.maxLength': 'Must be an integer.',
              'content.properties.cta.$ref': '`hero` would contain itself through `cta`.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const headline = await screen.findByRole('listitem', { name: /^headline/ })
    expect(within(headline).getByText('Must be an integer.')).toBeInTheDocument()
    expect(within(headline).getByLabelText('Max length')).toHaveAttribute('aria-invalid', 'true')

    const cta = screen.getByRole('listitem', { name: /^cta/ })
    expect(within(cta).getByText('`hero` would contain itself through `cta`.')).toBeInTheDocument()
    expect(within(cta).getByRole('combobox', { name: 'Target' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('puts the server’s refusal of one placeholder under the Placeholders control', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: {
              'content.properties.greeting.x-quillet.placeholders.1': '"name" is listed twice.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    give('hero', {
      ...HERO,
      properties: {
        ...HERO.properties,
        greeting: { type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } },
      },
      'x-quillet': { ...HERO['x-quillet'], order: [...HERO['x-quillet'].order, 'greeting'] },
    })
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const greeting = await screen.findByRole('listitem', { name: /^greeting/ })
    expect(within(greeting).getByLabelText('Placeholders')).toHaveAccessibleDescription(
      expect.stringContaining('"name" is listed twice.'),
    )
    expect(within(greeting).getByLabelText('Placeholders')).toHaveAttribute('aria-invalid', 'true')
  })

  it('lets a row the server’s refusal opened be closed again', async () => {
    // The refusal opens the row so the message under the control can be acted
    // on (§9.2). Having read it, the person may still shut the row.
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.properties.headline.maxLength': 'Must be an integer.' },
          },
          { status: 422 },
        ),
      ),
    )
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const headline = await screen.findByRole('listitem', { name: /^headline/ })
    await within(headline).findByText('Must be an integer.')
    await user.click(within(headline).getByRole('button', { name: 'Cancel headline' }))

    expect(within(headline).queryByLabelText('Name')).toBeNull()
  })

  it('puts a path with no control in the banner', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.$defs.thing': 'Unknown keyword `$defs`.' },
          },
          { status: 422 },
        ),
      ),
    )
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('$defs.thing — Unknown keyword `$defs`.')).toBeInTheDocument()
  })
})

/**
 * The asymmetry §3.4 never meant: *removing* a named field is confirmed with a
 * costed sentence (`field-row.tsx`), while *retyping* the same field discarded
 * everything it held on one mis-click, in silence, with no undo anywhere in the
 * builder. A Group's fifty sub-fields and a Block list's twenty components went
 * the same way, from a control in the same row as the one that asks.
 *
 * The carry rule itself is right — §3.4 says what a type change keeps — so what
 * is fixed here is that it now has to be agreed to.
 */
describe('retyping a field that holds something', () => {
  it('asks before discarding a group’s sub-fields, and keeps them on cancel', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Group')
    await user.click(within(row).getByRole('button', { name: 'Add field' }))
    await user.type(within(row).getAllByLabelText('Name').at(-1)!, 'city')

    // The first of them: the sub-field has a Type select of its own.
    const outerType = () => within(row).getAllByRole('combobox', { name: 'Type' })[0]
    await user.click(outerType())
    await user.click(screen.getByRole('option', { name: 'Text' }))

    const dialog = await screen.findByRole('dialog', {
      name: 'Change the type of `headline`?',
    })
    expect(
      within(dialog).getByText(
        '1 sub-field is discarded. A type change keeps the name, label, help, Required and Translatable, and nothing else.',
      ),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(outerType()).toHaveTextContent('Group')
    expect(within(row).getByRole('button', { name: 'Remove city' })).toBeInTheDocument()

    await user.click(outerType())
    await user.click(screen.getByRole('option', { name: 'Text' }))
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Change the type of `headline`?' }),
      ).getByRole('button', { name: 'Change type' }),
    )
    expect(within(row).getByRole('combobox', { name: 'Type' })).toHaveTextContent('Text')
  })

  it('asks before discarding a block list’s components', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Block list')
    await choose(user, within(row), 'Allowed components', 'cta')

    await user.click(within(row).getByRole('combobox', { name: 'Type' }))
    await user.click(screen.getByRole('option', { name: 'Text' }))

    expect(
      within(
        await screen.findByRole('dialog', { name: 'Change the type of `headline`?' }),
      ).getByText(
        '1 allowed component is discarded. A type change keeps the name, label, help, Required and Translatable, and nothing else.',
      ),
    ).toBeInTheDocument()
  })

  it('asks before discarding a select’s options', async () => {
    const { user, row } = await openField('headline')
    await choose(user, within(row), 'Type', 'Select')
    await user.type(within(row).getByLabelText('Options'), 'a')
    await user.click(within(row).getByRole('button', { name: 'Add option' }))
    await user.type(within(row).getByLabelText('Options'), 'b')
    await user.click(within(row).getByRole('button', { name: 'Add option' }))

    await user.click(within(row).getByRole('combobox', { name: 'Type' }))
    await user.click(screen.getByRole('option', { name: 'Text' }))

    expect(
      within(
        await screen.findByRole('dialog', { name: 'Change the type of `headline`?' }),
      ).getByText(
        '2 options are discarded. A type change keeps the name, label, help, Required and Translatable, and nothing else.',
      ),
    ).toBeInTheDocument()
  })

  it('asks nothing when there is nothing to discard', async () => {
    const { user, row } = await openField('headline')

    await choose(user, within(row), 'Type', 'Number')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(row).getByRole('combobox', { name: 'Type' })).toHaveTextContent('Number')
  })
})
