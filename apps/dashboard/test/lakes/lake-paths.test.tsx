import { describe, expect, it, onTestFinished } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { server } from '../msw/server'
import { seedLakeWorld, seedNestedLake } from '../msw/state'
import { renderRoute } from '../render'

const SITE = '/p/acme/lakes/site'
const CHECKOUT = '/p/acme/lakes/checkout-errors'
const ONE = '/api/v1/projects/:project/envs/:env/documents/*'

const table = () => screen.findByRole('table', { name: 'Fields' })
/** A field's input, named by the copy it points at — the one thing a rename leaves alone. */
const input = (key: string) => screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })
const saveButton = () => screen.getByRole('button', { name: 'Save' })

/** The table's paths, top to bottom, as drawn. */
const values = () =>
  within(screen.getByRole('table', { name: 'Fields' }))
    .getAllByRole('textbox')
    .map((box) => (box as HTMLInputElement).value)

async function retype(key: string, path: string) {
  await userEvent.clear(input(key))
  if (path !== '') await userEvent.type(input(key), path)
}

/** Every save's body, off the wire. */
function recordPuts(): unknown[] {
  const puts: unknown[] = []
  const record = async ({ request }: { request: Request }) => {
    if (request.method === 'PUT') puts.push(await request.clone().json())
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return puts
}

/** Every write the page sends, read off the wire. */
function recordWrites(): string[] {
  const sent: string[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method !== 'GET') sent.push(`${request.method} ${request.url}`)
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

async function openSite() {
  seedLakeWorld()
  seedNestedLake()
  await renderRoute(SITE)
  await table()
}

describe('a data lake’s paths', () => {
  it('heads the first column Path and draws a nested lake sorted by path', async () => {
    await openSite()

    expect(screen.getByRole('columnheader', { name: 'Path' })).toBeInTheDocument()
    expect(values()).toEqual(['done', 'errors.card-declined', 'general.buttons.add'])
    for (const box of within(await table()).getAllByRole('textbox')) {
      expect(box).not.toHaveAttribute('aria-invalid')
    }
    // Nothing to save: reading a lake sorted is no edit.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps a row in place while its path is typed and moves it when the edit is committed', async () => {
    await openSite()

    await retype('common/done', 'zzz')
    expect(values()).toEqual(['zzz', 'errors.card-declined', 'general.buttons.add'])

    await userEvent.tab()
    expect(values()).toEqual(['errors.card-declined', 'general.buttons.add', 'zzz'])
  })

  it('commits with Enter and keeps focus in the moved row', async () => {
    await openSite()

    await retype('common/done', 'zzz{Enter}')
    expect(values()).toEqual(['errors.card-declined', 'general.buttons.add', 'zzz'])
    await waitFor(() => expect(input('common/done')).toHaveFocus())

    await userEvent.keyboard('y')
    expect(values()).toEqual(['errors.card-declined', 'general.buttons.add', 'zzzy'])
    await userEvent.tab()
    expect(values()).toEqual(['errors.card-declined', 'general.buttons.add', 'zzzy'])
  })

  it('says a copy and a group cannot share a path, on both rows, naming the other', async () => {
    await openSite()

    await retype('common/done', 'errors')
    expect(input('common/done')).toHaveAccessibleDescription(
      copy.lakes.pathHasCopies('errors.card-declined'),
    )
    expect(input('errors/card-declined')).toHaveAccessibleDescription(
      copy.lakes.pathInsideCopy('errors'),
    )
    expect(input('common/done')).toHaveAttribute('aria-invalid', 'true')
    expect(input('errors/card-declined')).toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(saveButton()).toHaveAccessibleDescription('Fix the paths first')

    await retype('errors/card-declined', 'failures.card-declined')
    expect(input('common/done')).not.toHaveAccessibleDescription()
    expect(input('errors/card-declined')).not.toHaveAccessibleDescription()
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('names each path problem as typed', async () => {
    await openSite()
    const done = () => input('common/done')

    await retype('common/done', '')
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathEmpty)
    await retype('common/done', 'a..b')
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathSegment)
    await retype('common/done', 'a.__proto__')
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathReserved)
    await retype('common/done', 'a.b.c.d.e.f.g.h.i')
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathDeep(8))
    // Past the input's ceiling only by a paste, which the message still judges.
    fireEvent.change(done(), { target: { value: 'a'.repeat(257) } })
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathLong(256))
    await retype('common/done', 'general.buttons.add')
    expect(done()).toHaveAccessibleDescription(copy.lakes.pathTaken)
    expect(input('general/buttons/add')).toHaveAccessibleDescription(copy.lakes.pathTaken)
  })

  it('refuses to save while any row has a problem, and sends nothing', async () => {
    const writes = recordWrites()
    await openSite()

    await retype('common/done', 'errors')
    await userEvent.click(saveButton())

    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(writes).toEqual([])
  })

  it('puts a 422 about a dotted path under that row', async () => {
    seedLakeWorld()
    seedNestedLake()
    server.use(
      http.put(ONE, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.errors.card-declined': 'Points at a schema.' },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute(SITE)
    await table()

    await retype('common/done', 'finished')
    await userEvent.click(saveButton())

    await waitFor(() =>
      expect(input('errors/card-declined')).toHaveAccessibleDescription('Points at a schema.'),
    )
    expect(input('errors/card-declined')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText(copy.lakes.couldNotSave)).toBeNull()
  })

  it('opens a lake saved on 1.4.0 as one-segment paths and saves it unchanged', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    await renderRoute(CHECKOUT)
    const fields = await table()

    for (const box of within(fields).getAllByRole('textbox')) {
      expect(box).not.toHaveAttribute('aria-invalid')
    }
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')

    await retype('errors/retry', 'retryLater')
    await userEvent.click(saveButton())

    await waitFor(() => expect(puts).toHaveLength(1))
    const body = puts[0] as { content: Record<string, unknown> }
    expect(Object.keys(body.content)).toEqual(['done', 'cardDeclined', 'expired', 'retryLater'])
    expect(body.content).toEqual({
      done: { $ref: 'common/done' },
      cardDeclined: { $ref: 'errors/card-declined' },
      expired: { $ref: 'errors/expired' },
      retryLater: { $ref: 'errors/retry' },
    })
  })
})
