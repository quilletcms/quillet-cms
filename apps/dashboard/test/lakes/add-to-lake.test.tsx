import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const ONE = '/api/v1/projects/:project/envs/:env/documents/*'

/** Every request to `_lakes/<name>`, method first, read off the wire. */
interface Seen {
  method: string
  ifMatch: string | null
  body: unknown
}

function recordLake(name: string): Seen[] {
  const seen: Seen[] = []
  const record = ({ request }: { request: Request }) => {
    if (!new URL(request.url).pathname.endsWith(`/documents/_lakes/${name}`)) return
    const entry: Seen = {
      method: request.method,
      ifMatch: request.headers.get('If-Match'),
      body: null,
    }
    seen.push(entry)
    if (request.method === 'PUT') {
      void request
        .clone()
        .json()
        .then((body: unknown) => {
          entry.body = body
        })
    }
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return seen
}

/** The Add to data lake dialog, opened from the copy's Used by panel. */
async function openDialog(path: string) {
  await renderRoute(path)
  const panel = await screen.findByRole('region', { name: 'Used by' })
  await userEvent.click(await within(panel).findByRole('button', { name: copy.lakes.addToLake }))
  return screen.findByRole('dialog', { name: copy.lakes.addToLake })
}

/** Chooses `name` in the Data lake select, once the lakes have arrived. */
async function chooseLake(dialog: HTMLElement, name: string) {
  const select = await within(dialog).findByRole('combobox', { name: copy.lakes.lakeSelect })
  await waitFor(() => expect(within(select).getByRole('option', { name })).toBeInTheDocument())
  await userEvent.selectOptions(select, name)
}

/** The dialog's own footer, apart from the ✕ in its corner. */
const footerOf = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]') as HTMLElement

/** The lake `common-buttons`, as the test double holds it now. */
const commonButtons = () => state.documents.get(documentId('_lakes/common-buttons', 'en-US'))!

const fieldName = (dialog: HTMLElement) =>
  within(dialog).getByRole('textbox', { name: 'Field name' })

describe('Add to data lake', () => {
  it('adds the copy to the chosen lake under a prefilled name, as a draft', async () => {
    seedLakeWorld()
    // Arranged and tagged, so the save can be seen to keep both.
    state.documents.set(documentId('_lakes/common-buttons', 'en-US'), {
      ...commonButtons(),
      order: 3,
      tags: ['shared', 'buttons'],
    })
    const seen = recordLake('common-buttons')
    const dialog = await openDialog('/p/acme/content/errors/retry')
    expect(dialog).toHaveTextContent(copy.lakes.addToLakeDescription('errors/retry'))
    await chooseLake(dialog, 'common-buttons')
    await waitFor(() => expect(fieldName(dialog)).toHaveValue('retry'))

    const before = commonButtons()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(
      await within(dialog).findByText(copy.lakes.addedToLake('common-buttons', 'retry')),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Open common-buttons' })).toHaveAttribute(
      'href',
      '/p/acme/lakes/common-buttons',
    )
    // Done: the footer only closes.
    expect(
      within(footerOf(dialog))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Close'])
    expect(within(dialog).queryByRole('button', { name: 'Add' })).toBeNull()

    // Read fresh at submit, then a conditional write over exactly that version.
    const put = seen.findIndex((request) => request.method === 'PUT')
    expect(put).toBeGreaterThan(0)
    expect(seen[put - 1].method).toBe('GET')
    expect(seen[put].ifMatch).toBe(`W/"${before.contentHash}"`)
    await waitFor(() => expect(seen[put].body).not.toBeNull())
    const body = seen[put].body as {
      content: object
      title: unknown
      order: unknown
      tags: unknown
    }
    expect(Object.keys(body.content)).toEqual(['done', 'retry'])
    expect(body.content).toEqual({ done: { $ref: 'common/done' }, retry: { $ref: 'errors/retry' } })
    expect(body.title).toBe('Shared buttons')
    expect(body.order).toBe(3)
    expect(body.tags).toEqual(['shared', 'buttons'])

    // A draft: the live version is the one it was.
    const after = commonButtons()
    expect(after.version).toBe((before.version ?? 0) + 1)
    expect(after.publishedVersion).toBe(before.publishedVersion)

    // And the copy says so: the save refreshed what points at it.
    await userEvent.click(within(footerOf(dialog)).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const lakes = within(screen.getByRole('region', { name: 'Used by' })).getByRole('region', {
      name: copy.lakes.inLakes,
    })
    const link = await within(lakes).findByRole('link', { name: 'common-buttons' })
    expect(within(link.closest('li') as HTMLElement).getByText('as retry')).toBeInTheDocument()
  })

  it('appends to the lake as it is when Add is pressed, not as the dialog first read it', async () => {
    seedLakeWorld()
    const seen = recordLake('common-buttons')
    const dialog = await openDialog('/p/acme/content/errors/retry')
    await chooseLake(dialog, 'common-buttons')
    await waitFor(() => expect(fieldName(dialog)).toHaveValue('retry'))

    // Another editor adds a field while the dialog is open.
    const opened = commonButtons()
    const content = { done: { $ref: 'common/done' }, cancel: { $ref: 'common/cancel' } }
    const theirs = {
      ...opened,
      content,
      version: (opened.version ?? 0) + 1,
      // The hash the double gives that body, so its If-Match check agrees.
      contentHash: fx.documentView({ content }).contentHash,
    }
    state.documents.set(documentId('_lakes/common-buttons', 'en-US'), theirs)
    expect(theirs.contentHash).not.toBe(opened.contentHash)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(
      await within(dialog).findByText(copy.lakes.addedToLake('common-buttons', 'retry')),
    ).toBeInTheDocument()

    const put = seen.find((request) => request.method === 'PUT')!
    expect(put.ifMatch).toBe(`W/"${theirs.contentHash}"`)
    await waitFor(() => expect(put.body).not.toBeNull())
    const body = put.body as { content: object }
    expect(Object.keys(body.content)).toEqual(['done', 'cancel', 'retry'])
    expect(body.content).toEqual({
      done: { $ref: 'common/done' },
      cancel: { $ref: 'common/cancel' },
      retry: { $ref: 'errors/retry' },
    })
  })

  it('prefills past names the lake already holds', async () => {
    seedLakeWorld()
    const dialog = await openDialog('/p/acme/content/common/done')
    await chooseLake(dialog, 'common-buttons')

    await waitFor(() => expect(fieldName(dialog)).toHaveValue('done2'))
    expect(within(dialog).getByText(copy.lakes.alreadyInLake(['done']))).toBeInTheDocument()
  })

  it('checks the name against the chosen lake', async () => {
    seedLakeWorld()
    const dialog = await openDialog('/p/acme/content/errors/retry')
    await chooseLake(dialog, 'common-buttons')
    await waitFor(() => expect(fieldName(dialog)).toHaveValue('retry'))

    await userEvent.clear(fieldName(dialog))
    await userEvent.type(fieldName(dialog), 'done')

    expect(within(dialog).getByText(copy.lakes.fieldNameTaken)).toBeInTheDocument()
    expect(fieldName(dialog)).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('says when there is no lake to add to', async () => {
    const dialog = await openDialog('/p/acme/content/landing/hero')

    expect(await within(dialog).findByText(copy.lakes.noLakesYet)).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: copy.lakes.newLake })).toHaveAttribute(
      'href',
      '/p/acme/lakes',
    )
    expect(within(dialog).queryByRole('button', { name: 'Add' })).toBeNull()
  })

  it('refuses past 1000 fields', async () => {
    seedLakeWorld()
    const content = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`field${i}`, { $ref: `bulk/copy-${i}` }]),
    )
    state.documents.set(
      documentId('_lakes/big', 'en-US'),
      fx.documentView({ key: '_lakes/big', title: 'Big', content }),
    )
    const dialog = await openDialog('/p/acme/content/errors/retry')
    await chooseLake(dialog, 'big')

    expect(
      await within(dialog).findByText('A data lake holds at most 1000 fields.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('says the lake moved on when the conditional save is refused', async () => {
    seedLakeWorld()
    server.use(
      http.put(ONE, ({ request }) =>
        new URL(request.url).pathname.includes('/_lakes/')
          ? HttpResponse.json({ error: 'conflict', message: 'Moved.' }, { status: 409 })
          : undefined,
      ),
    )
    const dialog = await openDialog('/p/acme/content/errors/retry')
    await chooseLake(dialog, 'common-buttons')
    await waitFor(() => expect(fieldName(dialog)).toHaveValue('retry'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(copy.lakes.lakeMovedOn)
    expect(screen.getByRole('dialog', { name: copy.lakes.addToLake })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })
})
