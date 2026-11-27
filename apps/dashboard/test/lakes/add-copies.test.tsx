import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { MAX_LAKE_FIELDS } from '@/lib/lakes'
import { fx } from '../msw/fixtures'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

const LIST = '/api/v1/projects/:project/envs/:env/documents'
const CHECKOUT = '/p/acme/lakes/checkout-errors'

function put(row: DocumentView) {
  const id = documentId(row.key, row.locale)
  state.documents.set(id, row)
  state.versions.set(id, [])
}

const text = (key: string, content: string, title: string | null = null) =>
  fx.documentView({
    key,
    locale: 'en-US',
    type: 'text',
    title,
    content,
    publishedVersion: 1,
  })

/** The lake world, plus two copies whose keys end the way lake fields already do. */
function seed() {
  seedLakeWorld()
  put(text('buttons/done', 'OK'))
  put(text('errors/404', 'Not found'))
}

/** A lake of `n` fields, each pointing at a copy of its own. */
function seedFullLake(n: number) {
  seed()
  const content = Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`field${i}`, { $ref: `bulk/copy-${i}` }]),
  )
  put(fx.documentView({ key: '_lakes/big', title: 'Big', content }))
}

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

/** Only the whole-environment listing the picker reads, not the `_lakes/` one. */
const isRootListing = (request: Request) => !new URL(request.url).searchParams.get('prefix')

async function openPicker(path = CHECKOUT) {
  await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: copy.lakes.addCopies }))
  return screen.findByRole('dialog', { name: copy.lakes.addCopies })
}

/**
 * The open dialog, found without a role query over the whole page: behind it
 * a thousand-field lake is a thousand rows, and every `screen.getByRole`
 * would walk them all.
 */
const dialogNow = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement
const group = () =>
  waitFor(() => within(dialogNow()).getByRole('group', { name: copy.lakes.copiesList }))
const box = (key: string) =>
  within(within(dialogNow()).getByRole('group', { name: copy.lakes.copiesList })).getByRole(
    'checkbox',
    { name: new RegExp(`${key.replace(/[/.]/g, '\\$&')}$`) },
  )
const nameInput = (dialog: HTMLElement, key: string) =>
  within(dialog).getByRole('textbox', { name: copy.lakes.fieldInput(key) })

/** A click on the dimmed page around the dialog — its overlay, which is what a pointer lands on there. */
const clickOutside = () =>
  userEvent.click(document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!)

describe('Add copies', () => {
  it('offers every copy by title and key, and none of the rules or lakes', async () => {
    seed()
    await openPicker()
    const copies = await group()

    for (const key of [
      'common/done',
      'buttons/done',
      'errors/card-declined',
      'errors/retry',
      'errors/404',
      // Any type: the default world's json and markdown copies too.
      'landing/spring',
      'docs/intro',
      // `_index` in the name is not a folder's settings.
      'notes/old_index',
    ]) {
      expect(box(key)).toBeInTheDocument()
    }
    expect(within(copies).getByText('Done button')).toBeInTheDocument()
    expect(within(copies).queryByText('landing/_index')).toBeNull()
    expect(within(copies).queryByText(/_lakes\//)).toBeNull()
    expect(within(copies).queryByText(/_schemas\//)).toBeNull()
  })

  it('starts every opening with nothing ticked and nothing typed', async () => {
    seed()
    const dialog = await openPicker()
    await group()
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: copy.lakes.searchCopies }),
      'done',
    )
    await userEvent.click(box('buttons/done'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(dialogNow()).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.addCopies }))
    const again = await screen.findByRole('dialog', { name: copy.lakes.addCopies })
    await group()
    expect(within(again).getByRole('textbox', { name: copy.lakes.searchCopies })).toHaveValue('')
    expect(box('buttons/done')).not.toBeChecked()
    expect(within(again).queryByRole('heading', { name: copy.lakes.fieldNames })).toBeNull()
    expect(within(again).getByRole('button', { name: copy.lakes.addN(0) })).toBeDisabled()
  })

  it('adds a pick under the name the person gave it', async () => {
    seed()
    const dialog = await openPicker()
    await group()
    await userEvent.click(box('buttons/done'))
    const field = nameInput(dialog, 'buttons/done')
    await userEvent.clear(field)
    await userEvent.type(field, 'okButton')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.addN(1) }))

    await waitFor(() => expect(dialogNow()).toBeNull())
    expect(
      screen.getByRole('textbox', { name: copy.lakes.fieldInput('buttons/done') }),
    ).toHaveValue('okButton')
  })

  it('takes back a pick the search has hidden, by its own button', async () => {
    seed()
    const dialog = await openPicker()
    await group()
    await userEvent.click(box('buttons/done'))
    await userEvent.click(box('errors/404'))

    // The search no longer matches buttons/done: its box is gone from the list.
    await userEvent.type(within(dialog).getByLabelText(copy.lakes.searchCopies), '404')
    await waitFor(() =>
      expect(
        within(within(dialog).getByRole('group', { name: copy.lakes.copiesList })).queryByRole(
          'checkbox',
          { name: /buttons\/done$/ },
        ),
      ).toBeNull(),
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: copy.lakes.removePick('buttons/done') }),
    )

    expect(
      within(dialog).queryByRole('textbox', { name: copy.lakes.fieldInput('buttons/done') }),
    ).toBeNull()
    expect(nameInput(dialog, 'errors/404')).toBeInTheDocument()
    // Focus on the pick that is left, not on `<body>`.
    expect(
      within(dialog).getByRole('button', { name: copy.lakes.removePick('errors/404') }),
    ).toHaveFocus()
    expect(within(dialog).getByRole('button', { name: copy.lakes.addN(1) })).toBeEnabled()

    await userEvent.click(
      within(dialog).getByRole('button', { name: copy.lakes.removePick('errors/404') }),
    )
    expect(within(dialog).getByLabelText(copy.lakes.searchCopies)).toHaveFocus()
  })

  it('is not closed by a click outside it while anything is ticked', async () => {
    seed()
    const dialog = await openPicker()
    await group()

    await userEvent.click(box('buttons/done'))
    await clickOutside()
    expect(screen.getByRole('dialog', { name: copy.lakes.addCopies })).toBeInTheDocument()
    expect(nameInput(dialog, 'buttons/done')).toBeInTheDocument()

    // Escape is asked for, and still closes it.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('is closed by a click outside it with nothing ticked', async () => {
    seed()
    await openPicker()
    await group()

    await clickOutside()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('narrows by title or key as typed', async () => {
    seed()
    const dialog = await openPicker()
    await group()

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: copy.lakes.searchCopies }),
      'declined',
    )

    const options = within(await group()).getAllByRole('checkbox')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveAccessibleName(/errors\/card-declined$/)

    await userEvent.clear(within(dialog).getByRole('textbox', { name: copy.lakes.searchCopies }))
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: copy.lakes.searchCopies }),
      'nothing-like-this',
    )
    expect(within(dialog).getByText(copy.lakes.noCopyMatches)).toBeInTheDocument()
  })

  it('marks a copy already in the lake, and still lets it be added again', async () => {
    seed()
    await openPicker()
    await group()

    expect(box('common/done')).toHaveAccessibleDescription(copy.lakes.alreadyIn(['done']))
    expect(box('buttons/done')).not.toHaveAccessibleDescription()
    expect(box('common/done')).toBeEnabled()
    await userEvent.click(box('common/done'))
    expect(box('common/done')).toBeChecked()
  })

  it('prefills camelCase names and numbers a collision', async () => {
    seed()
    const dialog = await openPicker()
    await group()

    // Review Focus 2: two picks whose last segments collide with `done`, and
    // with each other, in one batch.
    await userEvent.click(box('common/done'))
    expect(nameInput(dialog, 'common/done')).toHaveValue('done2')
    await userEvent.click(box('buttons/done'))
    expect(nameInput(dialog, 'buttons/done')).toHaveValue('done3')
    await userEvent.click(box('common/done'))
    expect(
      within(dialog).queryByRole('textbox', { name: copy.lakes.fieldInput('common/done') }),
    ).toBeNull()
    expect(nameInput(dialog, 'buttons/done')).toHaveValue('done3')

    // Review Focus 4: a segment that is not an identifier.
    await userEvent.click(box('errors/404'))
    expect(nameInput(dialog, 'errors/404')).toHaveValue('_404')
    await userEvent.click(box('errors/card-declined'))
    expect(nameInput(dialog, 'errors/card-declined')).toHaveValue('cardDeclined2')

    expect(within(dialog).getByRole('heading', { name: copy.lakes.fieldNames })).toBeInTheDocument()
  })

  it('checks the names before adding, against the lake and the batch', async () => {
    seed()
    const dialog = await openPicker()
    await group()

    await userEvent.click(box('buttons/done'))
    const add = within(dialog).getByRole('button', { name: copy.lakes.addN(1) })
    expect(add).toBeEnabled()

    const field = nameInput(dialog, 'buttons/done')
    await userEvent.clear(field)
    await userEvent.type(field, 'retry')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(copy.lakes.fieldNameTaken)
    expect(add).toBeDisabled()

    // Against the batch too: two picks given one name are both refused.
    await userEvent.clear(field)
    await userEvent.type(field, 'ok')
    expect(add).toBeEnabled()
    await userEvent.click(box('errors/404'))
    const other = nameInput(dialog, 'errors/404')
    await userEvent.clear(other)
    await userEvent.type(other, 'ok')
    expect(field).toHaveAccessibleDescription(copy.lakes.fieldNameTaken)
    expect(other).toHaveAccessibleDescription(copy.lakes.fieldNameTaken)
    expect(within(dialog).getByRole('button', { name: copy.lakes.addN(2) })).toBeDisabled()
  })

  it('adds the picks to the draft, not to the server', async () => {
    seed()
    const writes = recordWrites()
    const dialog = await openPicker()
    await group()
    expect(within(dialog).getByRole('button', { name: copy.lakes.addN(0) })).toBeDisabled()

    await userEvent.click(box('buttons/done'))
    await userEvent.click(box('errors/404'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 2 copies' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const table = screen.getByRole('table', { name: 'Fields' })
    expect(
      within(table)
        .getAllByRole('textbox')
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(['done', 'cardDeclined', 'expired', 'retry', 'done2', '_404'])
    for (const key of ['buttons/done', 'errors/404']) {
      const row = screen
        .getByRole('textbox', { name: copy.lakes.fieldInput(key) })
        .closest('tr') as HTMLElement
      expect(row).toHaveTextContent(copy.lakes.notSavedYet)
    }
    expect(writes).toEqual([])
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled')
  })

  it('stops at 1000 fields', async () => {
    seedFullLake(999)
    const dialog = await openPicker('/p/acme/lakes/big')
    await group()
    expect(
      within(dialog).getByText('A data lake holds at most 1000 fields; 1 more fit.'),
    ).toBeInTheDocument()

    await userEvent.click(box('buttons/done'))
    expect(within(dialog).getByText(copy.lakes.roomFor(0, MAX_LAKE_FIELDS))).toBeInTheDocument()
    expect(box('buttons/done')).toBeEnabled()
    for (const key of ['common/done', 'errors/404', 'errors/retry']) {
      expect(box(key)).toBeDisabled()
    }
    // Unticking makes room again.
    await userEvent.click(box('buttons/done'))
    expect(box('common/done')).toBeEnabled()

    await userEvent.click(box('buttons/done'))
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.addN(1) }))
    await waitFor(() => expect(dialogNow()).toBeNull())

    // The draft is full now: the page's own button says why it does nothing.
    const button = screen.getByRole('button', { name: copy.lakes.addCopies })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription(copy.lakes.tooManyFields(MAX_LAKE_FIELDS))
    await userEvent.click(button)
    expect(dialogNow()).toBeNull()
  }, 30_000)

  it('shows the first 100 matches and says there are more', async () => {
    seed()
    // Only lakes and these copies, so the total is the 150 seeded here.
    for (const [id, row] of state.documents) {
      if (!row.key.startsWith('_lakes/')) state.documents.delete(id)
    }
    for (let i = 0; i < 150; i++) {
      put(text(`bulk/copy-${String(i).padStart(3, '0')}`, `Copy ${i}`))
    }
    const dialog = await openPicker()

    expect(within(await group()).getAllByRole('checkbox')).toHaveLength(100)
    expect(within(dialog).getByText(copy.lakes.showingFirst(100, 150))).toBeInTheDocument()
  })

  it('says when the environment has no copies at all', async () => {
    seed()
    for (const [id, row] of state.documents) {
      if (!row.key.startsWith('_lakes/')) state.documents.delete(id)
    }
    const dialog = await openPicker()
    expect(await within(dialog).findByText(copy.lakes.noCopies)).toBeInTheDocument()
  })

  it('shows the listing loading and failing', async () => {
    seed()
    const listing = gate()
    let calls = 0
    server.use(
      http.get(LIST, async ({ request }) => {
        if (!isRootListing(request)) return undefined
        calls += 1
        if (calls > 1) return undefined
        await listing.held
        return HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
      }),
    )
    const dialog = await openPicker()
    expect(
      within(dialog).getByRole('status', { name: copy.lakes.loadingCopies }),
    ).toBeInTheDocument()

    listing.release()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Broke.')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.tryAgain }))
    expect(await group()).toBeInTheDocument()
  })
})
