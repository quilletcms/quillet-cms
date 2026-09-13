import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'
import { builderPath, give, HERO } from './world'
import { readOnlyLabel } from '@/components/editor/content-label'

const KEY = '_schemas/hero'
const ID = documentId(KEY, 'en-US')
const VERSIONS = `${builderPath('hero')}?versions=true`

/** `HERO` with one more property, which is one more field in the builder. */
function withField(name: string, property: unknown): Record<string, unknown> {
  return {
    ...HERO,
    properties: { ...HERO.properties, [name]: property },
    'x-quillet': { ...HERO['x-quillet'], order: [...HERO['x-quillet'].order, name] },
  }
}

/** The bodies of `_schemas/hero`, newest first, and the head as the document. */
function history(...bodies: unknown[]): void {
  give('hero', bodies[0])
  state.documents.get(ID)!.version = bodies.length
  state.versions.set(
    ID,
    bodies.map((content, at) => fx.versionView({ number: bodies.length - at, content })),
  )
}

const sheetOf = () => screen.findByRole('dialog', { name: 'Versions of Hero' })

/** The sheet, once the history it was opened for has arrived. */
async function listedSheet(): Promise<HTMLElement> {
  const sheet = await sheetOf()
  await within(sheet).findByRole('list', { name: 'Versions' })
  return sheet
}

/** What a diff says, one sentence per row, nested rows flattened out. */
function rowsOf(scope: HTMLElement, label: string): string[] {
  return within(within(scope).getByRole('list', { name: label }))
    .getAllByRole('listitem')
    .map((row) => row.textContent ?? '')
}

describe('a component’s versions', () => {
  it('opens from the library’s Versions action and lists every version', async () => {
    give('hero', HERO)
    await renderRoute(VERSIONS)

    const sheet = await listedSheet()
    expect(within(sheet).getByText(`${KEY} (en-US)`)).toBeInTheDocument()
    expect(within(sheet).getByRole('listitem', { name: 'v2' })).toBeInTheDocument()
    const first = within(sheet).getByRole('listitem', { name: 'v1' })
    // The seeded component is published at v1 and edited since, so exactly one
    // row is the interval readers are being served.
    expect(within(first).getByText('Published')).toBeInTheDocument()
  })

  it('says what changed between a version and the one before it', async () => {
    history(HERO, { ...HERO, title: 'Hero one' })
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    await user.click(within(sheet).getByRole('button', { name: 'What changed in v2' }))

    expect(rowsOf(sheet, 'What changed in v2')).toEqual(['Settings: title "Hero one" → "Hero"'])
  })

  it('says a version is the first one', async () => {
    history(HERO, { ...HERO, title: 'Hero one' })
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    await user.click(within(sheet).getByRole('button', { name: 'What changed in v1' }))

    expect(within(sheet).getByText('First version.')).toBeInTheDocument()
  })

  it('compares any two versions', async () => {
    history(withField('promo', { $ref: 'cta' }), HERO, HERO, { ...HERO, properties: {} })
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'From' }), 'v2')
    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'To' }), 'v4')

    expect(within(sheet).getByText('From v2 to v4')).toBeInTheDocument()
    expect(rowsOf(sheet, 'From v2 to v4')).toEqual(['Added promo (Component: cta)'])
  })

  it('compares the head with the one before it before anything is chosen', async () => {
    history(withField('promo', { $ref: 'cta' }), HERO)
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    expect(within(sheet).getByText('From v1 to v2')).toBeInTheDocument()
    expect(rowsOf(sheet, 'From v1 to v2')).toEqual(['Added promo (Component: cta)'])
  })

  it('shows the two bodies when a version is not a builder component', async () => {
    // The version outside the grammar is the older one, so the *head* is still
    // a component the library can name — a schema nobody could open in the
    // builder is exactly the history this has to survive.
    history(HERO, { type: 'object', properties: { a: { oneOf: [] } } })
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    await user.click(within(sheet).getByRole('button', { name: 'What changed in v2' }))
    const changed = within(sheet).getByRole('group', { name: 'What changed in v2' })

    expect(
      within(changed).getByText('This version is not a builder component; compare the JSON.'),
    ).toBeInTheDocument()
    // Shown outright rather than behind Show JSON: there is nothing else to
    // read, and a disclosure over the only answer is a click for its own sake.
    expect(
      await within(changed).findByRole('textbox', { name: readOnlyLabel('v1') }),
    ).toHaveTextContent('"oneOf"')
    expect(within(changed).getByRole('textbox', { name: readOnlyLabel('v2') })).toHaveTextContent(
      '"Hero"',
    )
  })

  it('offers the JSON under every field diff too', async () => {
    history(withField('promo', { $ref: 'cta' }), HERO)
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    await user.click(within(sheet).getByRole('button', { name: 'What changed in v2' }))
    const changed = within(sheet).getByRole('group', { name: 'What changed in v2' })
    await user.click(within(changed).getByRole('button', { name: 'Show JSON' }))

    expect(await within(changed).findByRole('textbox', { name: readOnlyLabel('v1') })).toBeVisible()
    expect(within(changed).getByRole('textbox', { name: readOnlyLabel('v2') })).toBeVisible()
  })

  it('restores an old version as a new draft', async () => {
    history(HERO, { ...HERO, title: 'Hero one' })
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    const row = within(sheet).getByRole('listitem', { name: 'v1' })
    await user.click(within(row).getByRole('button', { name: 'Restore as new draft' }))

    await waitFor(() => expect(state.documents.get(ID)!.version).toBe(3))
    expect(state.versions.get(ID)![0].message).toBe('Restored v1')
    // And the builder is open on the restored body rather than on the one it
    // was seeded with, which is the half a refetch alone does not do.
    expect(await screen.findByLabelText('Title')).toHaveValue('Hero one')
  })

  it('shows a restore refusal inside the sheet', async () => {
    history(HERO, { ...HERO, title: 'Hero one' })
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.x-quillet.order': 'List every field: "cta" is missing.' },
          },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    await renderRoute(VERSIONS)
    const sheet = await listedSheet()

    const row = within(sheet).getByRole('listitem', { name: 'v1' })
    await user.click(within(row).getByRole('button', { name: 'Restore as new draft' }))

    expect(
      await within(row).findByText(
        'Could not restore this version — x-quillet.order: List every field: "cta" is missing.',
      ),
    ).toBeInTheDocument()
  })

  it('will not restore over unsaved work, and says why', async () => {
    history(HERO, { ...HERO, title: 'Hero one' })
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await user.type(await screen.findByLabelText('Title'), '!')

    await user.click(screen.getByRole('button', { name: 'Versions' }))
    const sheet = await listedSheet()
    const restore = within(within(sheet).getByRole('listitem', { name: 'v1' })).getByRole(
      'button',
      { name: 'Restore as new draft' },
    )
    expect(restore).toHaveAttribute('aria-disabled', 'true')
    await user.click(restore)

    expect(state.documents.get(ID)!.version).toBe(2)
    expect(
      within(sheet).getByText('This component has unsaved changes. Save or discard them first.'),
    ).toBeInTheDocument()
  })

  it('has four states', async () => {
    give('hero', HERO)
    const path = '/api/v1/projects/:project/envs/:env/versions/*'

    // Loading, while the request is in flight and nothing can be said yet.
    server.use(http.get(path, () => delay('infinite') as never))
    const first = await renderRoute(VERSIONS)
    expect(await screen.findByRole('status', { name: 'Loading the versions' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    first.unmount()

    // Failed, with a way to ask again.
    server.resetHandlers()
    server.use(
      http.get(path, () =>
        HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 }),
      ),
    )
    const second = await renderRoute(VERSIONS)
    const sheet = await sheetOf()
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('No.')
    expect(within(sheet).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    second.unmount()

    // Empty, which is a document the API has a row for and no content in.
    server.resetHandlers()
    server.use(http.get(path, () => HttpResponse.json({ items: [], nextCursor: null })))
    const third = await renderRoute(VERSIONS)
    expect(await within(await sheetOf()).findByText('No versions yet')).toBeInTheDocument()
    third.unmount()

    // And the list, which the rest of these tests are about.
    server.resetHandlers()
    await renderRoute(VERSIONS)
    expect(await within(await sheetOf()).findByRole('listitem', { name: 'v2' })).toBeInTheDocument()
  })
})
