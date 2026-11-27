import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import type { LakeField } from '@/api/hooks/lakes'
import { FieldTable } from '@/components/lakes/field-table'
import { copy } from '@/lib/copy'
import { server } from '../msw/server'
import { seedLakeWorld } from '../msw/state'
import { renderRoute, renderWithRouter } from '../render'

const FIELDS = '/api/v1/projects/:project/envs/:env/lakes/:name/fields'
const BROKE = 'The lake store is unreachable.'
const CHECKOUT = '/p/acme/lakes/checkout-errors'

const table = () => screen.findByRole('table', { name: 'Fields' })

/**
 * A cell by its column, because the first cell also carries the copy and the
 * value on a stacked line for a phone, and jsdom draws both.
 */
const COLUMNS = ['Field', 'Copy', 'Value', 'Translations', 'Actions'] as const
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

async function retype(key: string, name: string) {
  await userEvent.clear(input(key))
  await userEvent.type(input(key), name)
}

describe('a data lake’s page', () => {
  it('draws one row per field in stored order, with the copy, the value and a mark per locale', async () => {
    seedLakeWorld()
    await renderRoute(`${CHECKOUT}?locale=uk-UA`)
    const fields = await table()

    expect(screen.getByRole('heading', { level: 1, name: 'checkout-errors' })).toBeInTheDocument()
    expect(screen.getByText('Checkout errors')).toBeInTheDocument()
    expect(
      within(fields)
        .getAllByRole('textbox')
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['done', 'cardDeclined', 'expired', 'retry'])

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

    await retype('errors/card-declined', 'card-declined')
    expect(screen.getByText(copy.lakes.fieldNameGrammar)).toBeInTheDocument()
    expect(input('errors/card-declined')).toHaveAttribute('aria-invalid', 'true')
    expect(input('errors/card-declined')).toHaveAccessibleDescription(copy.lakes.fieldNameGrammar)
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(saveButton()).toHaveAccessibleDescription(copy.lakes.fixNamesFirst)

    await retype('errors/card-declined', 'cardDeclined')
    expect(screen.queryByText(copy.lakes.fieldNameGrammar)).toBeNull()

    // Review Focus 1: uniqueness is checked across every row on every edit.
    await retype('common/done', 'retry')
    expect(input('common/done')).toHaveAccessibleDescription(copy.lakes.fieldNameTaken)
    expect(input('errors/retry')).toHaveAccessibleDescription(copy.lakes.fieldNameTaken)
    expect(input('errors/retry')).toHaveAttribute('aria-invalid', 'true')

    await retype('errors/retry', 'retryLater')
    expect(screen.queryByText(copy.lakes.fieldNameTaken)).toBeNull()
    expect(input('common/done')).not.toHaveAttribute('aria-invalid', 'true')
    expect(input('errors/retry')).not.toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')

    // The one name the grammar allows that is not a field.
    await retype('errors/expired', '__proto__')
    expect(input('errors/expired')).toHaveAccessibleDescription(copy.lakes.fieldNameReserved)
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
        onRemove={() => {}}
      />,
    )

    expect(cell(rowOf('common/done'), 'Value')).toHaveTextContent('Done')
    expect(within(rowOf('common/added')).getByText(copy.lakes.notSavedYet)).toBeInTheDocument()
    expect(within(rowOf('common/added')).queryByRole('list')).toBeNull()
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

  it('says a lake with no fields is empty, and offers Add copies', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/lakes/onboarding')

    expect(await screen.findByText(copy.lakes.emptyLakeTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.lakes.emptyLakeDescription)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.lakes.addCopies })).toBeInTheDocument()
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

    const card = fields.parentElement as HTMLElement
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
    const { router } = await renderRoute(`${CHECKOUT}?env=main`)
    await table()

    await retype('common/done', 'finished')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')

    await userEvent.click(screen.getByRole('combobox', { name: 'Environment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))

    // The guard asks first, and the address has not moved while it does.
    const leaving = await screen.findByRole('dialog')
    expect(leaving).toHaveTextContent('Leave without saving?')
    expect(router.state.location.search).toMatchObject({ env: 'main' })
    await userEvent.click(within(leaving).getByRole('button', { name: 'Leave' }))

    await waitFor(() => expect(router.state.location.search).toMatchObject({ env: 'staging' }))
    // Remounted from staging's read: the edit made on main is not on screen.
    await waitFor(() => expect(input('common/done')).toHaveValue('done'))
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(writes).toEqual([])
  })
})
