import { describe, expect, it, onTestFinished } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import type { LakeField } from '@/api/hooks/lakes'
import { FieldTable } from '@/components/lakes/field-table'
import { copy } from '@/lib/copy'
import { fx, hash } from '../msw/fixtures'
import { recordLimitBodies } from '../msw/limit-bodies'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state, type Role } from '../msw/state'
import { renderRoute, renderWithRouter } from '../render'

const FIELDS = '/api/v1/projects/:project/envs/:env/lakes/:name/fields'
const BROKE = 'The lake store is unreachable.'
const CHECKOUT = '/p/acme/lakes/checkout-errors'

const table = () => screen.findByRole('table', { name: 'Fields' })

/**
 * A cell by its column, because the first cell also carries the copy and the
 * value on a stacked line for a phone, and jsdom draws both.
 */
const COLUMNS = ['Path', 'Copy', 'Value', 'Translations', 'Actions'] as const
const cell = (row: HTMLElement, column: (typeof COLUMNS)[number]) =>
  within(row).getAllByRole('cell')[COLUMNS.indexOf(column)]

/** A field's input, named by the copy it points at — the one thing a rename leaves alone. */
const input = (key: string) => screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })
const rowOf = (key: string) => input(key).closest('tr') as HTMLElement

const saveButton = () => screen.getByRole('button', { name: 'Save' })

/** Every write the page sends, method and address, read off the wire. */
function recordWrites(): string[] {
  const sent: string[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method !== 'GET') sent.push(`${request.method} ${request.url}`)
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

/**
 * A lake of json copies beside the world's: `settings/limits`, drafted in the
 * default locale only, and `settings/flags`, published there and in uk-UA.
 */
function seedJsonLake() {
  seedLakeWorld()
  const rows = [
    fx.documentView({ key: 'settings/limits', locale: 'en-US', content: { max: 3 } }),
    fx.documentView({
      key: 'settings/flags',
      locale: 'en-US',
      content: { beta: true },
      publishedVersion: 1,
    }),
    fx.documentView({
      key: 'settings/flags',
      locale: 'uk-UA',
      content: { beta: false },
      publishedVersion: 1,
    }),
    fx.documentView({
      key: '_lakes/settings',
      title: null,
      content: { limits: { $ref: 'settings/limits' }, flags: { $ref: 'settings/flags' } },
    }),
  ]
  for (const row of rows) state.documents.set(documentId(row.key, row.locale), row)
}

async function retype(key: string, name: string) {
  await userEvent.clear(input(key))
  await userEvent.type(input(key), name)
}

describe('a data lake’s page', () => {
  it('draws one row per field sorted by path, with the copy, the value and a mark per locale', async () => {
    seedLakeWorld()
    await renderRoute(`${CHECKOUT}?locale=uk-UA`)
    const fields = await table()

    expect(screen.getByRole('heading', { level: 1, name: 'checkout-errors' })).toBeInTheDocument()
    expect(screen.getByText('Checkout errors')).toBeInTheDocument()
    expect(
      within(fields)
        .getAllByRole('textbox')
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['cardDeclined', 'done', 'expired', 'retry'])

    const done = rowOf('common/done')
    const link = within(cell(done, 'Copy')).getByRole('link', { name: 'common/done' })
    expect(link.getAttribute('href')).toMatch(/^\/p\/acme\/content\/common\/done\?/)
    await waitFor(() => expect(cell(done, 'Value')).toHaveTextContent('Готово'))

    const marks = within(done).getByRole('list', { name: 'Translations of done' })
    expect(
      within(marks)
        .getAllByRole('listitem')
        .map((item) => item.getAttribute('title')),
    ).toEqual(['en-US: published', 'uk-UA: published', 'de-DE: inherited from en-US'])
    expect(within(marks).getByRole('listitem', { name: 'en-US: published' })).toBeInTheDocument()
    expect(within(marks).getByText('en-US ✓')).toBeInTheDocument()
    expect(within(marks).getByText('de-DE ↩')).toBeInTheDocument()

    const declined = rowOf('errors/card-declined')
    expect(cell(declined, 'Value')).toHaveTextContent('Card declined')
    expect(within(cell(declined, 'Value')).getByText('inherited from en-US')).toHaveClass('sr-only')

    const expired = rowOf('errors/expired')
    expect(within(cell(expired, 'Copy')).getByText(copy.lakes.missingCopy)).toBeInTheDocument()
    expect(cell(expired, 'Value')).toHaveTextContent(copy.lakes.noSuchCopy)

    const retry = rowOf('errors/retry')
    expect(cell(retry, 'Value')).toHaveTextContent(copy.lakes.notPublished)
    const retryMarks = within(retry).getByRole('list', { name: 'Translations of retry' })
    expect(
      within(retryMarks).getByRole('listitem', { name: 'en-US: draft, not published' }),
    ).toBeInTheDocument()
    expect(
      within(retryMarks).getByRole('listitem', { name: 'uk-UA: nothing published' }),
    ).toBeInTheDocument()
  })

  it('changes the Value column with the locale, and says so in the column name', async () => {
    seedLakeWorld()
    const { router } = await renderRoute(`${CHECKOUT}?locale=uk-UA`)
    await table()
    expect(screen.getByRole('columnheader', { name: 'Value (uk-UA)' })).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText(copy.lakes.locale), 'de-DE')

    expect(await screen.findByRole('columnheader', { name: 'Value (de-DE)' })).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ locale: 'de-DE' })
    const value = cell(rowOf('common/done'), 'Value')
    await waitFor(() => expect(value).toHaveTextContent('Done'))
    expect(value).toHaveTextContent('↩')
  })

  it('says a json copy with nothing served is not published, rather than pointing at its JSON', async () => {
    seedJsonLake()
    await renderRoute('/p/acme/lakes/settings')
    await table()

    const limits = cell(rowOf('settings/limits'), 'Value')
    await waitFor(() => expect(limits).toHaveTextContent(copy.lakes.notPublished))
    expect(limits).not.toHaveTextContent(copy.lakes.jsonValue)
  })

  it('marks a json value served from the default locale, and not one served in its own', async () => {
    seedJsonLake()
    const { router } = await renderRoute('/p/acme/lakes/settings?locale=de-DE')
    await table()

    const inherited = cell(rowOf('settings/flags'), 'Value')
    await waitFor(() => expect(inherited).toHaveTextContent(copy.lakes.jsonValue))
    expect(inherited).toHaveTextContent('↩')
    expect(within(inherited).getByText(copy.lakes.inheritedValue('en-US'))).toHaveClass('sr-only')

    await router.navigate({ to: '.', search: { locale: 'uk-UA' } })
    const own = cell(rowOf('settings/flags'), 'Value')
    await waitFor(() => expect(screen.getByLabelText(copy.lakes.locale)).toHaveValue('uk-UA'))
    expect(own).toHaveTextContent(copy.lakes.jsonValue)
    expect(own).not.toHaveTextContent('↩')
    expect(within(own).queryByText(copy.lakes.inheritedValue('en-US'))).toBeNull()
  })

  it('names a field’s marks by its copy while its name is cleared', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    await within(rowOf('common/done')).findByRole('list', { name: 'Translations of done' })

    await userEvent.clear(input('common/done'))
    expect(
      within(rowOf('common/done')).getByRole('list', { name: 'Translations of common/done' }),
    ).toBeInTheDocument()
  })

  it('reads an unknown ?locale= as the default locale', async () => {
    seedLakeWorld()
    await renderRoute(`${CHECKOUT}?locale=fr-FR`)
    await table()

    expect(screen.getByRole('columnheader', { name: 'Value (en-US)' })).toBeInTheDocument()
    expect(screen.getByLabelText(copy.lakes.locale)).toHaveValue('en-US')
  })

  it('shows how to load it, for the locale on screen', async () => {
    seedLakeWorld()
    await renderRoute(`${CHECKOUT}?locale=uk-UA`)
    await table()

    expect(
      screen.getByText("await q.lake('checkout-errors', { locale: 'uk-UA' })"),
    ).toBeInTheDocument()
    expect(screen.getByText(copy.lakes.howToLoad, { exact: false })).toBeInTheDocument()
  })

  it('renames a field in place and checks it as typed', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()

    await retype('errors/card-declined', 'card declined')
    expect(screen.getByText(copy.lakes.pathSegment)).toBeInTheDocument()
    expect(input('errors/card-declined')).toHaveAttribute('aria-invalid', 'true')
    expect(input('errors/card-declined')).toHaveAccessibleDescription(copy.lakes.pathSegment)
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(saveButton()).toHaveAccessibleDescription(copy.lakes.fixNamesFirst)

    await retype('errors/card-declined', 'cardDeclined')
    expect(screen.queryByText(copy.lakes.pathSegment)).toBeNull()

    // Review Focus 1: uniqueness is checked across every row on every edit.
    await retype('common/done', 'retry')
    expect(input('common/done')).toHaveAccessibleDescription(copy.lakes.pathTaken)
    expect(input('errors/retry')).toHaveAccessibleDescription(copy.lakes.pathTaken)
    expect(input('errors/retry')).toHaveAttribute('aria-invalid', 'true')

    await retype('errors/retry', 'retryLater')
    expect(screen.queryByText(copy.lakes.pathTaken)).toBeNull()
    expect(input('common/done')).not.toHaveAttribute('aria-invalid', 'true')
    expect(input('errors/retry')).not.toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')

    // The one segment the grammar allows that cannot be part of a path.
    await retype('errors/expired', '__proto__')
    expect(input('errors/expired')).toHaveAccessibleDescription(copy.lakes.pathReserved)
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('says a field the saved version does not have must be saved first', async () => {
    const field = (key: string, name: string): LakeField => ({
      name,
      key,
      exists: true,
      type: 'text',
      title: null,
      locales: { 'en-US': { state: 'published', preview: 'Done' } },
    })
    await renderWithRouter(
      <FieldTable
        slug="acme"
        urlEnv={undefined}
        locales={['en-US']}
        defaultLocale="en-US"
        locale="en-US"
        fields={[
          { id: 'a', name: 'done', key: 'common/done' },
          { id: 'b', name: 'added', key: 'common/added' },
        ]}
        info={new Map([['common/done', field('common/done', 'done')]])}
        infoError={null}
        onRetry={() => {}}
        problems={new Map()}
        onRename={() => {}}
        onCommit={() => {}}
        onRemove={() => {}}
      />,
    )

    expect(cell(rowOf('common/done'), 'Value')).toHaveTextContent('Done')
    expect(within(rowOf('common/added')).getByText(copy.lakes.notSavedYet)).toBeInTheDocument()
    expect(within(rowOf('common/added')).queryByRole('list')).toBeNull()
  })

  it('follows a newer version while it has no edits, and keeps the edits while it has', async () => {
    seedLakeWorld()
    const id = documentId('_lakes/checkout-errors', 'en-US')
    const { queryClient } = await renderRoute(CHECKOUT)
    await table()

    /** Somebody else's save, and this page's document read again. */
    async function theirsLanded(content: Record<string, { $ref: string }>) {
      const row = state.documents.get(id)!
      state.documents.set(id, {
        ...row,
        version: (row.version ?? 1) + 1,
        content,
        contentHash: hash(content),
      })
      // Inside `act`, and past the query cache's own notification — a timer
      // of its own — so the page has drawn the read before anything is asserted.
      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: ['document'] })
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }

    await theirsLanded({ done: { $ref: 'common/done' }, retry: { $ref: 'errors/retry' } })
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: copy.lakes.fieldInput('errors/expired') }),
      ).toBeNull(),
    )
    expect(
      within(await table())
        .getAllByRole('textbox')
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['done', 'retry'])
    // Followed, not edited: nothing to save, and no field waiting on a save.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByText(copy.lakes.notSavedYet)).toBeNull()

    await retype('common/done', 'label')
    await theirsLanded({ done: { $ref: 'common/done' } })
    expect(input('common/done')).toHaveValue('label')
    expect(input('errors/retry')).toHaveValue('retry')
  })

  it('removes a field from the draft only', async () => {
    seedLakeWorld()
    const writes = recordWrites()
    await renderRoute(CHECKOUT)
    await table()
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions('expired') }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.removeField }))

    expect(
      screen.queryByRole('textbox', { name: copy.lakes.fieldInput('errors/expired') }),
    ).toBeNull()
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
    expect(writes).toEqual([])
  })

  it('hands focus on after a removal, in the order drawn: the next row, the previous one, then Add copies', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    const remove = async (field: string) => {
      await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions(field) }))
      await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.removeField }))
    }

    // Drawn cardDeclined, done, expired, retry. A middle row: the one after it.
    await remove('done')
    await waitFor(() => expect(input('errors/expired')).toHaveFocus())
    // The last row: the one before it.
    await remove('retry')
    await waitFor(() => expect(input('errors/expired')).toHaveFocus())

    await remove('cardDeclined')
    await remove('expired')
    // No row left: the way to add one.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: copy.lakes.addCopies })).toHaveFocus(),
    )
  })

  it('names two rows for one copy apart', async () => {
    seedLakeWorld()
    const id = documentId('_lakes/checkout-errors', 'en-US')
    state.documents.set(id, {
      ...state.documents.get(id)!,
      content: { done: { $ref: 'common/done' }, finished: { $ref: 'common/done' } },
    })
    await renderRoute(CHECKOUT)
    await table()

    expect(input('common/done')).toHaveValue('done')
    expect(
      screen.getByRole('textbox', { name: copy.lakes.fieldInput('common/done', 2) }),
    ).toHaveValue('finished')
    expect(copy.lakes.fieldInput('common/done', 2)).toBe('Path for common/done (2)')
  })

  it('offers Open copy for a copy that exists and not for one that does not', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions('done') }))
    const open = await screen.findByRole('menuitem', { name: copy.lakes.openCopy })
    expect(open.getAttribute('href')).toMatch(/^\/p\/acme\/content\/common\/done\?/)
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions('expired') }))
    await screen.findByRole('menuitem', { name: copy.lakes.removeField })
    expect(screen.queryByRole('menuitem', { name: copy.lakes.openCopy })).toBeNull()
  })

  it('keeps the table when every row is removed from a lake that has fields saved', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()

    for (const name of ['done', 'cardDeclined', 'expired', 'retry']) {
      await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions(name) }))
      await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.removeField }))
    }

    expect(screen.getByText(copy.lakes.allRemoved)).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Fields' })).toBeInTheDocument()
    expect(screen.queryByText(copy.lakes.emptyLakeTitle)).toBeNull()
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('says a lake with no fields is empty, and offers Add copies', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/lakes/onboarding')

    expect(await screen.findByText(copy.lakes.emptyLakeTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.lakes.emptyLakeDescription)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.lakes.addCopies })).toBeInTheDocument()
    expect(screen.queryByText(copy.lakes.allRemoved)).toBeNull()
  })

  it('says a lake that is not there is not there', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/lakes/nope')

    expect(await screen.findByText(copy.lakes.noSuchLake('nope'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: copy.lakes.backToList })).toHaveAttribute(
      'href',
      '/p/acme/lakes',
    )
  })

  it('shows the fields read failing without hiding the field names', async () => {
    seedLakeWorld()
    server.use(
      http.get(FIELDS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute(CHECKOUT)
    const fields = await table()

    // The card, around the box the rows scroll in.
    const card = fields.parentElement?.parentElement as HTMLElement
    expect(await within(card).findByRole('alert')).toHaveTextContent(BROKE)
    expect(within(card).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(input('errors/card-declined')).toHaveValue('cardDeclined')
    expect(within(fields).getByRole('link', { name: 'errors/card-declined' })).toBeInTheDocument()
  })

  it('opens the history and a past version', async () => {
    seedLakeWorld()
    const { router } = await renderRoute(CHECKOUT)
    await table()

    await userEvent.click(screen.getByRole('button', { name: 'History' }))
    const sheet = await screen.findByRole('dialog')
    // Newest first: v2, then v1.
    const views = await within(sheet).findAllByRole('button', { name: 'View' })
    await userEvent.click(views[1])

    expect(await screen.findByRole('button', { name: 'Restore as new draft' })).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ version: 1 })
    expect(screen.queryByRole('table', { name: 'Fields' })).toBeNull()
  })

  it('deletes the lake after asking, and goes back to the list', async () => {
    seedLakeWorld()
    const writes = recordWrites()
    const { router } = await renderRoute(CHECKOUT)
    await table()

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.lakeActions }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.deleteLake }))

    const dialog = await screen.findByRole('dialog', { name: copy.lakes.deleteTitle })
    expect(dialog).toHaveTextContent('_lakes/checkout-errors')
    expect(dialog).toHaveTextContent(copy.lakes.deleteDescription)
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.deleteLake }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/lakes'))
    expect(writes).toEqual([
      expect.stringMatching(
        /^DELETE .*\/envs\/main\/documents\/_lakes\/checkout-errors\?locale=en-US$/,
      ),
    ])
  })

  it('keeps an unsaved edit out of another environment', async () => {
    seedLakeWorld()
    const writes = recordWrites()
    const reads: string[] = []
    const record = ({ request }: { request: Request }) => {
      if (request.method === 'GET') reads.push(new URL(request.url).pathname)
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))
    const { router } = await renderRoute(`${CHECKOUT}?env=main`)
    await table()

    await retype('common/done', 'finished')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')

    await userEvent.click(screen.getByRole('combobox', { name: 'Environment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))

    // The guard asks first, and the address has not moved while it does.
    const leaving = await screen.findByRole('dialog')
    expect(leaving).toHaveTextContent('Leave without saving?')
    expect(leaving).toHaveTextContent(
      'This data lake has unsaved changes to its content. Leaving now discards them.',
    )
    expect(router.state.location.search).toMatchObject({ env: 'main' })
    await userEvent.click(within(leaving).getByRole('button', { name: 'Leave' }))

    await waitFor(() => expect(router.state.location.search).toMatchObject({ env: 'staging' }))
    // Remounted from staging's read: the edit made on main is not on screen.
    await waitFor(() => expect(input('common/done')).toHaveValue('done'))
    expect(reads).toContain('/api/v1/projects/acme/envs/staging/documents/_lakes/checkout-errors')
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(writes).toEqual([])
  })
})

describe('a data lake’s access', () => {
  async function openLake(
    name: string,
    { role, groups = [], limited }: { role: Role; groups?: string[]; limited?: string[] },
  ) {
    seedLakeWorld()
    state.role = role
    state.access = {
      groups: groups.map((group) => fx.accessGroup(group)),
      limits:
        limited === undefined
          ? []
          : [fx.accessLimit({ kind: 'lake', path: name, groups: limited })],
    }
    const bodies = recordLimitBodies()
    await renderRoute(`/p/acme/lakes/${name}`)
    await table()
    return bodies
  }

  it('limits the lake from its menu', async () => {
    const bodies = await openLake('checkout-errors', { role: 'owner', groups: ['web'] })
    await userEvent.click(screen.getByRole('button', { name: copy.lakes.lakeActions }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.access.menuItem }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(copy.access.lakeNote)
    // Both choices, opened on what the lake holds: public.
    expect(await within(dialog).findByRole('radio', { name: 'Public' })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Limited to groups' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'web' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        kind: 'lake',
        path: 'checkout-errors',
        access: 'limited',
        groups: ['web'],
      }),
    )
    // And the title says so, once the dialog has gone.
    expect(await screen.findByText('Limited to web')).toBeInTheDocument()
  })

  it('gives focus back to the actions menu when its Access dialog closes', async () => {
    await openLake('checkout-errors', { role: 'owner', groups: ['web'] })
    const actions = screen.getByRole('button', { name: copy.lakes.lakeActions })
    await userEvent.click(actions)
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.access.menuItem }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Limited to groups' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'web' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(actions).toHaveFocus())
  })

  it('says that its access could not be read, where a limit would be', async () => {
    server.use(
      http.get('/api/v1/projects/:project/access', () =>
        HttpResponse.json(
          { error: 'internal', message: 'Access could not be read.' },
          { status: 500 },
        ),
      ),
    )
    await openLake('checkout-errors', { role: 'viewer', limited: ['web'] })
    expect(await screen.findByText(copy.access.lakeAccessFailed)).toBeInTheDocument()
    expect(screen.queryByText(/^Limited/)).toBeNull()
  })

  it('says which groups a limited lake is for', async () => {
    await openLake('checkout-errors', { role: 'editor', groups: ['web'], limited: ['web'] })
    expect(await screen.findByText('Limited to web')).toBeInTheDocument()
  })

  it('says that a lake limited to no group is read by no key', async () => {
    await openLake('checkout-errors', { role: 'viewer', limited: [] })
    expect(await screen.findByText(copy.access.lakeLimitedToNone)).toBeInTheDocument()
  })

  it('says nothing about access for a public lake', async () => {
    await openLake('checkout-errors', { role: 'owner', groups: ['web'] })
    expect(screen.queryByText(/^Limited/)).toBeNull()
  })

  it('does not offer Access to an editor', async () => {
    await openLake('checkout-errors', { role: 'editor', groups: ['web'] })
    await userEvent.click(screen.getByRole('button', { name: copy.lakes.lakeActions }))
    await screen.findByRole('menuitem', { name: copy.lakes.deleteLake })
    expect(screen.queryByRole('menuitem', { name: copy.access.menuItem })).toBeNull()
  })
})
