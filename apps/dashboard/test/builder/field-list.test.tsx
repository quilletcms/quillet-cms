import { describe, expect, it } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '../msw/server'
import { renderRoute } from '../render'
import { builderPath, dataTransfer, give, HERO, manyFields } from './world'

const SCHEMAS = '/api/v1/projects/:project/envs/:env/schemas'

/** A component with a group in it, which is the one shape with two lists. */
const WITH_GROUP = {
  type: 'object',
  title: 'Hero',
  properties: {
    address: {
      type: 'object',
      properties: { street: { type: 'string' }, city: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['street', 'city'] },
    },
    headline: { type: 'string' },
  },
  additionalProperties: false,
  'x-quillet': { order: ['address', 'headline'] },
}

/** A group already holding the most sub-fields the builder supports. */
function groupAtBound() {
  const names = Array.from({ length: 50 }, (_, index) => `s${index + 1}`)
  return {
    type: 'object',
    title: 'Hero',
    properties: {
      address: {
        type: 'object',
        properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
        additionalProperties: false,
        'x-quillet': { order: names },
      },
    },
    additionalProperties: false,
    'x-quillet': { order: ['address'] },
  }
}

const fields = () => screen.getByRole('list', { name: 'Fields' })
const rows = () => within(fields()).getAllByRole('listitem')
const labels = () => rows().map((row) => row.getAttribute('aria-label'))

describe('the field list', () => {
  it('adds a field as an expanded row with the name box focused', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })

    await user.click(screen.getByRole('button', { name: 'Add field' }))

    const added = rows().at(-1)!
    expect(within(added).getByLabelText('Name')).toHaveFocus()
    expect(added).toHaveAttribute('aria-label', 'New field, Text')
  })

  it('keeps a field’s edits and closes the row on Save', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^headline/ })

    await user.click(within(row).getByRole('button', { name: 'Edit headline' }))
    await user.type(within(row).getByLabelText('Label'), 'Headline text')
    await user.click(within(row).getByRole('button', { name: 'Save headline' }))

    expect(within(row).queryByLabelText('Name')).toBeNull()
    expect(within(row).getByText('Headline text')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Edit headline' })).toHaveFocus()
  })

  it('puts the field back as it was and closes the row on Cancel', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^headline/ })

    await user.click(within(row).getByRole('button', { name: 'Edit headline' }))
    await user.type(within(row).getByLabelText('Label'), 'Headline text')
    await user.click(within(row).getByRole('button', { name: 'Cancel headline' }))

    expect(within(row).queryByLabelText('Name')).toBeNull()
    expect(within(row).getByText('headline')).toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'Edit headline' }))
    expect(within(row).getByLabelText('Label')).toHaveValue('')
  })

  it('puts the cursor in the name box of a row somebody opened', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^headline/ })

    await user.click(within(row).getByRole('button', { name: 'Edit headline' }))

    expect(within(row).getByLabelText('Name')).toHaveFocus()
  })

  it('removes a row that was never kept when its Cancel is pressed', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })
    const before = rows().length

    await user.click(screen.getByRole('button', { name: 'Add field' }))
    await user.click(within(rows().at(-1)!).getByRole('button', { name: 'Cancel the new field' }))

    // Nothing to put back and nothing to confirm: Cancel undoes the Add.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rows()).toHaveLength(before)
  })

  it('reverts rather than removes a row that was added and then kept', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })
    const before = rows().length

    await user.click(screen.getByRole('button', { name: 'Add field' }))
    const added = rows().at(-1)!
    await user.type(within(added).getByLabelText('Name'), 'subtitle')
    await user.click(within(added).getByRole('button', { name: 'Save subtitle' }))

    await user.click(within(added).getByRole('button', { name: 'Edit subtitle' }))
    await user.type(within(added).getByLabelText('Label'), 'Subtitle')
    await user.click(within(added).getByRole('button', { name: 'Cancel subtitle' }))

    expect(rows()).toHaveLength(before + 1)
    expect(within(added).getByText('subtitle')).toBeInTheDocument()
  })

  it('removes an empty row without asking', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })
    const before = rows().length

    await user.click(screen.getByRole('button', { name: 'Add field' }))
    await user.click(within(rows().at(-1)!).getByRole('button', { name: 'Remove' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rows()).toHaveLength(before)
  })

  it('names the field and counts its instances when confirming a removal', async () => {
    const user = userEvent.setup()
    // `page` is the seeded component with instances: both locales of
    // `landing/spring` are bound to it.
    await renderRoute(builderPath('page'))
    const row = await screen.findByRole('listitem', { name: /^title/ })

    await user.click(within(row).getByRole('button', { name: 'Remove title' }))

    const dialog = screen.getByRole('dialog', { name: 'Remove the field `title`?' })
    expect(
      within(dialog).getByText(
        '2 instances have this field. They keep it until they are saved; a save will then refuse the unknown field.',
      ),
    ).toBeInTheDocument()
  })

  it('says instances keep the field when the count is unknown', async () => {
    give('hero', HERO)
    server.use(
      http.get(SCHEMAS, () =>
        HttpResponse.json({ error: 'internal', message: 'Something went wrong.' }, { status: 500 }),
      ),
    )
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const row = await screen.findByRole('listitem', { name: /^headline/ })

    await user.click(within(row).getByRole('button', { name: 'Remove headline' }))

    const dialog = screen.getByRole('dialog', { name: 'Remove the field `headline`?' })
    expect(
      within(dialog).getByText(
        'Instances that have this field keep it until they are saved; a save will then refuse the unknown field.',
      ),
    ).toBeInTheDocument()
  })

  it('moves a row with Alt and an arrow, announces it, and keeps the handle focused', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })

    const handle = within(within(fields()).getByRole('listitem', { name: /^image/ })).getByRole(
      'button',
      { name: 'Move image' },
    )
    handle.focus()
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(labels()).toEqual([
      expect.stringMatching(/^image/),
      expect.stringMatching(/^headline/),
      expect.stringMatching(/^cta/),
      expect.stringMatching(/^sku/),
    ])
    expect(screen.getByText('image moved to position 1 of 4.')).toBeInTheDocument()
    expect(
      within(within(fields()).getByRole('listitem', { name: /^image/ })).getByRole('button', {
        name: 'Move image',
      }),
    ).toHaveFocus()
  })

  it('does nothing at the ends of the list', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })

    within(within(fields()).getByRole('listitem', { name: /^headline/ }))
      .getByRole('button', { name: 'Move headline' })
      .focus()
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(labels()[0]).toMatch(/^headline/)
  })

  it('says how the handle works, once for the whole list', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))

    const handles = await screen.findAllByRole('button', { name: /^Move / })
    const hintId = handles[0].getAttribute('aria-describedby')!
    expect(document.getElementById(hintId)).toHaveTextContent(
      'Alt+Up and Alt+Down move this field; drag it with a pointer.',
    )
    // One hint, pointed at by every handle.
    for (const handle of handles) expect(handle).toHaveAttribute('aria-describedby', hintId)
  })

  it('reorders with a pointer drag too', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })

    const data = dataTransfer()
    const before = rows()
    fireEvent.dragStart(before[1], { dataTransfer: data })
    fireEvent.dragOver(before[0], { dataTransfer: data })
    expect(rows()[0]).toHaveAttribute('data-drop-position', 'before')

    fireEvent.drop(rows()[0], { dataTransfer: data })
    expect(labels()[0]).toMatch(/^image/)
  })

  it('refuses to drag a sub-field out of its group', async () => {
    give('hero', WITH_GROUP)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const group = await screen.findByRole('listitem', { name: /^address/ })
    await user.click(within(group).getByRole('button', { name: 'Edit address' }))

    const inner = within(group).getByRole('list', { name: 'Fields of address' })
    const subRows = within(inner).getAllByRole('listitem')
    const data = dataTransfer()
    fireEvent.dragStart(subRows[0], { dataTransfer: data })

    const rootRow = within(fields()).getByRole('listitem', { name: /^headline/ })
    fireEvent.dragOver(rootRow, { dataTransfer: data })
    expect(rootRow).not.toHaveAttribute('data-drop-position')
  })

  it('stops at 100 root fields and says so', async () => {
    give('cta', manyFields(100))
    await renderRoute(builderPath('cta'))

    const add = await screen.findByRole('button', { name: 'Add field' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByText('This component has the most fields the builder supports.'),
    ).toBeInTheDocument()
  })

  it('stops at 50 fields in a group', async () => {
    give('hero', groupAtBound())
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    const group = await screen.findByRole('listitem', { name: /^address/ })
    await user.click(within(group).getByRole('button', { name: 'Edit address' }))

    expect(
      within(group).getByText('This group has the most fields the builder supports.'),
    ).toBeInTheDocument()
    // And the root list, which is nowhere near its own bound, still adds one.
    // The root's own button is the last one in the document: the group's list
    // — and its Add field — sit inside a row of the list above it.
    expect(screen.getAllByRole('button', { name: 'Add field' }).at(-1)).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('shows a row collapsed with its type and badges', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))

    const row = await screen.findByRole('listitem', { name: /^headline/ })
    expect(within(row).getByText('Text')).toBeInTheDocument()
    expect(within(row).getByText('Required')).toBeInTheDocument()
    const shared = within(fields()).getByRole('listitem', { name: /^sku/ })
    expect(within(shared).getByText('Not translated')).toBeInTheDocument()
    // An embedded component carries neither: its own fields hold the flags.
    const cta = within(fields()).getByRole('listitem', { name: /^cta/ })
    expect(within(cta).queryByText('Not translated')).toBeNull()
  })
})
