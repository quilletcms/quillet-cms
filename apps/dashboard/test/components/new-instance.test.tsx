import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/components`

/** The library, with one component's actions open. */
async function openActions(label: string) {
  const user = userEvent.setup()
  const rendered = await renderRoute(path)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: new RegExp(`^${label}`) })
  await user.click(within(row).getByRole('button', { name: `Actions for ${label}` }))
  return { user, ...rendered }
}

/** The New instance dialog, open on a component. */
async function openDialog(label: string) {
  const opened = await openActions(label)
  await opened.user.click(screen.getByRole('menuitem', { name: 'New instance' }))
  return {
    ...opened,
    dialog: await screen.findByRole('dialog', { name: `New instance of ${label}` }),
  }
}

async function chooseFolder(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: 'Folder' }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('creating an instance', () => {
  it('seeds a new instance from the component and opens its form', async () => {
    const { user, router, dialog } = await openDialog('hero')

    // Pre-filled from the component's own name, slugified.
    const key = within(dialog).getByLabelText('Key')
    await waitFor(() => expect(key).toHaveValue('hero'))
    await user.clear(key)
    await user.type(key, 'spring-hero')
    await chooseFolder(user, 'docs/')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/content/docs/spring-hero`),
    )
    const created = state.documents.get('docs/spring-hero@en-US')
    // `title` is required with no default; `subtitle` is optional with none.
    expect(created?.content).toEqual({ title: '' })
    expect(created?.schema).toBe('hero')
  })

  it('offers no reserved folder, _lakes/ among them', async () => {
    seedLakeWorld()
    const { user } = await openDialog('hero')
    await user.click(screen.getByRole('combobox', { name: 'Folder' }))
    // The lake world's copies make their own folders, so the list is loaded.
    expect(await screen.findByRole('option', { name: 'errors/' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^_lakes\// })).toBeNull()
  })

  it('seeds every default the component declares, required or not', async () => {
    state.documents.get('_schemas/hero@en-US')!.content = {
      type: 'object',
      title: 'Hero',
      properties: {
        headline: { type: 'string', default: 'Hello' },
        tone: { type: 'string', enum: ['calm', 'loud'], default: 'loud' },
        shown: { type: 'boolean', default: true },
      },
      required: ['headline'],
      additionalProperties: false,
      'x-quillet': { order: ['headline', 'tone', 'shown'] },
    }
    const { user, dialog } = await openDialog('Hero')

    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'summer-hero')
    await chooseFolder(user, 'docs/')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => expect(state.documents.has('docs/summer-hero@en-US')).toBe(true))
    expect(state.documents.get('docs/summer-hero@en-US')?.content).toEqual({
      headline: 'Hello',
      tone: 'loud',
      shown: true,
    })
  })

  it('creates a first instance of a component whose template and plural are required', async () => {
    state.documents.get('_schemas/hero@en-US')!.content = {
      type: 'object',
      title: 'Hero',
      properties: {
        greeting: { type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } },
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
        note: { type: 'object', 'x-quillet': { widget: 'plural' } },
      },
      required: ['greeting', 'items'],
      additionalProperties: false,
      'x-quillet': { order: ['greeting', 'items', 'note'] },
    }
    const { user, router, dialog } = await openDialog('Hero')

    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'cart-hero')
    await chooseFolder(user, 'docs/')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/content/docs/cart-hero`),
    )
    expect(state.documents.get('docs/cart-hero@en-US')?.content).toEqual({
      greeting: '{{ name }}',
      items: { one: '{{ count }}', other: '{{ count }}' },
    })
  })

  it('sends schema: null where the folder’s default is already this component', async () => {
    const { user, dialog } = await openDialog('hero')

    // `landing/` defaults to `hero` in the seed.
    await chooseFolder(user, 'landing/')
    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'summer')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => expect(state.documents.has('landing/summer@en-US')).toBe(true))
    // A document that names its own component goes on naming it after the
    // folder's default changes, which is how a folder somebody re-bound leaves
    // one page behind.
    expect(state.documents.get('landing/summer@en-US')?.schema).toBeNull()
  })

  it('keeps the title the person gave it', async () => {
    const { user, dialog } = await openDialog('hero')

    await user.type(within(dialog).getByLabelText('Title'), 'Summer hero')
    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'summer-two')
    await chooseFolder(user, 'docs/')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => expect(state.documents.has('docs/summer-two@en-US')).toBe(true))
    expect(state.documents.get('docs/summer-two@en-US')?.title).toBe('Summer hero')
  })

  it('puts a taken key under the Key box', async () => {
    const { user, dialog } = await openDialog('hero')

    await chooseFolder(user, 'landing/')
    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'spring')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() =>
      expect(key).toHaveAccessibleDescription(
        /A document with this key already exists in this environment\./,
      ),
    )
  })

  it('puts a key the grammar refuses under the same box', async () => {
    const { user, dialog } = await openDialog('hero')

    const key = within(dialog).getByLabelText('Key')
    await user.clear(key)
    await user.type(key, 'Spring Hero')
    await user.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => expect(key).toHaveAccessibleDescription(/Use lowercase letters/))
  })
})

describe('a singleton’s one instance', () => {
  it('is opened rather than created over and over', async () => {
    const { user } = await openActions('Settings')

    expect(screen.getByRole('menuitem', { name: 'Open instance' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'New instance' })).toBeNull()
    await user.click(screen.getByRole('menuitem', { name: 'Open instance' }))

    await waitFor(() => expect(state.documents.has('_singletons/settings@en-US')).toBe(true))
    expect(state.documents.get('_singletons/settings@en-US')?.content).toEqual({ siteName: '' })
    // Never a `schema`: a singleton is bound implicitly and the API refuses one.
    expect(state.documents.get('_singletons/settings@en-US')?.schema).toBeNull()
  })

  it('is created on the first open and opened on the next', async () => {
    const { user, router } = await openActions('Settings')
    await user.click(screen.getByRole('menuitem', { name: 'Open instance' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/p/${fx.project.slug}/content/_singletons/settings`,
      ),
    )
  })

  it('opens an existing singleton without writing over it', async () => {
    state.documents.set(
      '_singletons/settings@en-US',
      fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
    )
    const { user, router } = await openActions('Settings')
    await user.click(screen.getByRole('menuitem', { name: 'Open instance' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/p/${fx.project.slug}/content/_singletons/settings`,
      ),
    )
    expect(state.documents.get('_singletons/settings@en-US')?.content).toEqual({
      siteName: 'Acme',
    })
  })
})
