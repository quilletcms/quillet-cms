import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { copy } from '@/lib/copy'
import { MAX_LAKE_FIELDS } from '@/lib/lakes'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, seedNestedLake, state } from '../msw/state'
import { renderRoute } from '../render'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

const CHECKOUT = '/p/acme/lakes/checkout-errors'
const SITE = '/p/acme/lakes/site'
const BUTTONS = ['general/buttons/add', 'general/buttons/cancel', 'general/buttons/dialog/close']

function put(row: DocumentView) {
  const id = documentId(row.key, row.locale)
  state.documents.set(id, row)
  state.versions.set(id, [])
}

/**
 * The lake world and the nested lake, without the default world's copies, so
 * the folders offered are the ones these tests name. Its rules and folder
 * settings stay: they are what must never be offered.
 */
function seed() {
  for (const [id, row] of state.documents) {
    if (!row.key.startsWith('_')) state.documents.delete(id)
  }
  seedLakeWorld()
  seedNestedLake()
}

/** Every request the page sends, method and address, read off the wire. */
function recordRequests(): { method: string; url: string; body: Promise<unknown> | null }[] {
  const sent: { method: string; url: string; body: Promise<unknown> | null }[] = []
  const record = ({ request }: { request: Request }) => {
    sent.push({
      method: request.method,
      url: request.url,
      body: request.method === 'PUT' ? request.clone().json() : null,
    })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

async function openPicker(path = CHECKOUT) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: copy.lakes.addCopies }))
  await screen.findByRole('dialog', { name: copy.lakes.addCopies })
  return rendered
}

/** The open dialog, found without walking a large lake's table behind it. */
const dialogNow = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement
const group = () =>
  waitFor(() => within(dialogNow()).getByRole('group', { name: copy.lakes.copiesList }))
const box = (key: string) =>
  within(within(dialogNow()).getByRole('group', { name: copy.lakes.copiesList })).getByRole(
    'checkbox',
    { name: new RegExp(`(^|[^/])${key.replace(/[/.]/g, '\\$&')}$`) },
  )
const pathInput = (key: string) =>
  within(dialogNow()).getByRole('textbox', { name: copy.lakes.fieldInput(key) })
const folderSelect = () => within(dialogNow()).getByRole('combobox', { name: copy.lakes.addFolder })
const addFolderButton = () =>
  within(dialogNow()).getByRole('button', { name: copy.lakes.addFolderButton })

async function addFolder(option: string) {
  await userEvent.selectOptions(folderSelect(), option)
  await userEvent.click(addFolderButton())
}

describe('Add a folder', () => {
  it('offers only folders that hold copies, never _schemas/, _lakes/ or an _index', async () => {
    seed()
    await openPicker()
    await group()

    expect(
      within(folderSelect())
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Choose a folder',
      'common/ (1)',
      'errors/ (2)',
      'general/ (3)',
      'general/buttons/ (3)',
      'general/buttons/dialog/ (1)',
    ])
    expect(folderSelect()).toHaveValue('')
    expect(addFolderButton()).toBeDisabled()
  })

  it('puts every copy under a folder, at any depth, in the batch with its path', async () => {
    seed()
    const sent = recordRequests()
    await openPicker()
    await group()

    await addFolder('general/buttons/ (3)')

    expect(BUTTONS.map((key) => (pathInput(key) as HTMLInputElement).value)).toEqual([
      'general.buttons.add',
      'general.buttons.cancel',
      'general.buttons.dialog.close',
    ])
    for (const key of BUTTONS) expect(box(key)).toBeChecked()
    expect(within(dialogNow()).getByRole('status')).toHaveTextContent(
      'Added 3 copies from general/buttons/.',
    )
    // Back to nothing chosen, ready for another folder.
    expect(folderSelect()).toHaveValue('')

    await userEvent.click(within(dialogNow()).getByRole('button', { name: copy.lakes.addN(3) }))
    await waitFor(() => expect(dialogNow()).toBeNull())
    for (const key of BUTTONS) {
      expect(screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })).toBeInTheDocument()
    }
    expect(sent.filter((request) => request.method !== 'GET')).toEqual([])
  })

  it('skips copies already in the lake, and says so', async () => {
    seed()
    await openPicker(SITE)
    await group()

    await addFolder('general/buttons/ (3)')

    expect(within(dialogNow()).getByRole('status')).toHaveTextContent(
      'Added 2 copies from general/buttons/. 1 already in this data lake was skipped.',
    )
    expect(
      within(dialogNow()).queryByRole('textbox', {
        name: copy.lakes.fieldInput('general/buttons/add'),
      }),
    ).toBeNull()
    expect(pathInput('general/buttons/cancel')).toHaveValue('general.buttons.cancel')
    expect(within(dialogNow()).getByRole('button', { name: copy.lakes.addN(2) })).toBeEnabled()
  })

  it('does not add a copy twice when it was already ticked', async () => {
    seed()
    await openPicker()
    await group()

    await userEvent.click(box('general/buttons/add'))
    await addFolder('general/buttons/ (3)')

    expect(
      within(dialogNow())
        .getAllByRole('textbox', { name: /^Path for / })
        .map((input) => input.getAttribute('aria-label')),
    ).toEqual(BUTTONS.map((key) => copy.lakes.fieldInput(key)))
    expect(within(dialogNow()).getByRole('status')).toHaveTextContent(
      'Added 2 copies from general/buttons/.',
    )
  })

  it('adds at most what fits under 10 000 and says how many were left out', async () => {
    seed()
    const content = Object.fromEntries(
      Array.from({ length: MAX_LAKE_FIELDS - 2 }, (_, i) => [
        `field${i}`,
        { $ref: `bulk/copy-${i}` },
      ]),
    )
    const id = documentId('_lakes/checkout-errors', 'en-US')
    state.documents.set(id, { ...state.documents.get(id)!, content })
    await openPicker()
    await group()

    await addFolder('general/buttons/ (3)')

    expect(within(dialogNow()).getByRole('status')).toHaveTextContent(
      'Added 2 copies from general/buttons/. 1 did not fit: a data lake holds at most 10 000 fields.',
    )
    expect(box('general/buttons/add')).toBeChecked()
    expect(box('general/buttons/cancel')).toBeChecked()
    for (const key of ['general/buttons/dialog/close', 'common/done', 'errors/retry']) {
      expect(box(key)).toBeDisabled()
    }
    await userEvent.selectOptions(folderSelect(), 'common/ (1)')
    expect(addFolderButton()).toBeDisabled()
  }, 30_000)

  it('is a one-time add: a copy put in the folder later is not in the lake', async () => {
    seed()
    const sent = recordRequests()
    const first = await openPicker(SITE)
    await group()

    await addFolder('general/ (3)')
    await userEvent.click(within(dialogNow()).getByRole('button', { name: copy.lakes.addN(2) }))
    await waitFor(() => expect(dialogNow()).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent.some((request) => request.method === 'PUT')).toBe(true))

    const body = (await sent.find((request) => request.method === 'PUT')!.body) as {
      content: Record<string, { $ref: string }>
    }
    const refs = Object.values(body.content).map((value) => value.$ref)
    for (const key of BUTTONS) expect(refs).toContain(key)
    await waitFor(() => expect(screen.getByText(copy.lakes.saved)).toBeInTheDocument())
    first.unmount()

    put(
      fx.documentView({
        key: 'general/buttons/ok',
        type: 'text',
        title: 'OK',
        content: 'OK',
        publishedVersion: 1,
      }),
    )
    await renderRoute(SITE)
    expect(
      await screen.findByRole('textbox', { name: copy.lakes.fieldInput('general/buttons/cancel') }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('textbox', { name: copy.lakes.fieldInput('general/buttons/ok') }),
    ).toBeNull()
  })

  it('leaves a copy-or-group clash from the prefill for the person to fix', async () => {
    seed()
    put(
      fx.documentView({
        key: 'errors',
        type: 'text',
        title: null,
        content: 'Something went wrong',
        publishedVersion: 1,
      }),
    )
    await openPicker(SITE)
    await group()

    await userEvent.click(box('errors'))
    const field = pathInput('errors')
    // Not renamed: only an exact path is taken.
    expect(field).toHaveValue('errors')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(copy.lakes.pathHasCopies('errors.card-declined'))
    const add = within(dialogNow()).getByRole('button', { name: copy.lakes.addN(1) })
    expect(add).toBeDisabled()

    await userEvent.clear(field)
    await userEvent.type(field, 'errors-general')
    expect(field).not.toHaveAttribute('aria-invalid')
    expect(add).toBeEnabled()
  })

  it('reads nothing more from the API to add a folder', async () => {
    seed()
    await openPicker()
    await group()

    const sent = recordRequests()
    await addFolder('general/buttons/ (3)')
    expect(within(dialogNow()).getByRole('status')).toHaveTextContent(
      'Added 3 copies from general/buttons/.',
    )
    expect(sent).toEqual([])
  })
})
