import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'
import type { CompareItem } from '../msw/fixtures'

const ALL = '/p/acme/promote?from=staging'

async function compare() {
  const rendered = await renderRoute(ALL)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

function rowOf(key: string, locale = 'en-US'): HTMLElement {
  return screen.getByRole('checkbox', { name: `${key} (${locale})` }).closest('tr') as HTMLElement
}

async function promote(count: number) {
  await userEvent.click(screen.getByRole('button', { name: copy.promote.promoteCount(count) }))
  const dialog = await screen.findByRole('dialog')
  await userEvent.click(within(dialog).getByRole('button', { name: copy.promote.confirm }))
}

/** Refuses every promotion with one envelope. */
function refuseWith(status: number, body: Record<string, unknown>) {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/promote', () =>
      HttpResponse.json(body, { status }),
    ),
  )
}

describe('the refusals a promotion can land on', () => {
  it('marks the rows a 409 base_mismatch names and keeps the rest selected', async () => {
    refuseWith(409, {
      error: 'base_mismatch',
      message: 'Another writer changed these documents; compare again and retry.',
      conflicts: [{ key: 'docs/intro', locale: 'en-US', remoteVersion: 9, remoteHash: 'moved' }],
    })
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)

    expect(await screen.findByText(copy.promote.changedSinceCompared('main'))).toBeInTheDocument()
    // The row that moved, marked with the head the target holds now…
    const intro = rowOf('docs/intro')
    expect(within(intro).getByText(copy.promote.changedIn('main'))).toBeInTheDocument()
    expect(within(intro).getByText('v9')).toBeInTheDocument()
    // …and every other row still selected, because nothing was applied.
    expect(screen.getByRole('checkbox', { name: 'landing/spring (en-US)' })).toBeChecked()
  })

  it('re-applies the selection to the rows a fresh comparison left alone', async () => {
    refuseWith(409, {
      error: 'base_mismatch',
      message: 'Another writer changed these documents; compare again and retry.',
      conflicts: [{ key: 'docs/intro', locale: 'en-US', remoteVersion: 9, remoteHash: 'moved' }],
    })
    await compare()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)
    await screen.findByText(copy.promote.changedSinceCompared('main'))

    // The world moves on under the report: `docs/intro` now has a new head.
    state.compare = state.compare.map((row) =>
      row.key === 'docs/intro' ? { ...row, targetHash: 'moved', targetVersion: 9 } : row,
    )
    // Scoped to the banner: the table's summary line has a “Compare again” of
    // its own, and `Banner` puts an action outside the live region it names.
    await userEvent.click(
      within(screen.getByTestId('promote-refusal')).getByRole('button', {
        name: copy.promote.compareAgain,
      }),
    )

    // The row whose target moved loses its tick; the one that did not keeps it.
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'docs/intro (en-US)' })).not.toBeChecked(),
    )
    expect(screen.getByRole('checkbox', { name: 'landing/spring (en-US)' })).toBeChecked()
    // The footer counts the same set the dialog would name and the API would
    // be sent — one selection, three views of it.
    expect(screen.getByRole('button', { name: copy.promote.promoteCount(1) })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: copy.promote.promoteCount(1) }))
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByRole('heading', {
        name: copy.promote.confirmTitle(1, 'staging', 'main'),
      }),
    ).toBeInTheDocument()
  })

  it('names what a deletion is still used by, and links to each one', async () => {
    // The double refuses this key, which is not in the seeded report.
    const inUse: CompareItem = { ...state.compare[4], key: 'notes/in-use' }
    state.compare = [inUse]
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: copy.promote.selectAllRemoved('main') }),
    )
    await promote(1)

    expect(await screen.findByText(copy.promote.stillInUse('main'))).toBeInTheDocument()
    expect(screen.getByText(copy.promote.inUseHelp)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'notes/in-use (en-US)' })).toHaveAttribute(
      'href',
      expect.stringContaining('notes/in-use'),
    )
  })

  it('lists the folders a 403 refuses, and offers to drop them', async () => {
    const locked: CompareItem = { ...state.compare[1], key: 'locked/thing' }
    state.compare = [locked, state.compare[1]]
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)

    expect(await screen.findByText(copy.promote.forbiddenFolders(1))).toBeInTheDocument()
    // The key is in the table too, so the banner is what is under test here.
    const banner = screen.getByTestId('promote-refusal')
    expect(within(banner).getByText('locked/thing')).toBeInTheDocument()
    expect(
      within(banner).getByText('Folder locked/ accepts changes only from the CLI.'),
    ).toBeInTheDocument()

    await userEvent.click(within(banner).getByRole('button', { name: copy.promote.deselectThem }))

    // The refused key is dropped and the rest of the selection survives.
    expect(
      await screen.findByRole('button', { name: copy.promote.promoteCount(1) }),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'locked/thing (en-US)' })).not.toBeChecked()
  })

  it('puts each 422 sentence on the row it is about, and says nothing was applied', async () => {
    refuseWith(422, {
      error: 'validation_failed',
      message: 'Could not promote.',
      fields: {
        'entries.0.content.title': 'Must be a string.',
        _form: 'This promotion covers a schema that is not published here.',
      },
    })
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)

    // `entries.0` is the first entry of the chunk, which is `docs/intro`.
    const intro = await waitFor(() => rowOf('docs/intro'))
    expect(within(intro).getByText('Must be a string.')).toBeInTheDocument()
    expect(within(intro).getByText(copy.promote.refused)).toBeInTheDocument()
    const path = within(intro).getByText('content.title')
    expect(path.tagName).toBe('CODE')

    const banner = screen.getByRole('alert')
    expect(
      within(banner).getByText('This promotion covers a schema that is not published here.'),
    ).toBeInTheDocument()
    expect(within(banner).getByText(copy.promote.nothingWasPromoted)).toBeInTheDocument()
  })

  it('has its own sentence for a 429, and a way to try again', async () => {
    refuseWith(429, {
      error: 'rate_limited',
      message: 'Too many attempts. Try again in a minute.',
    })
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)

    expect(await screen.findByText(copy.promote.tooManyPromotions)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.promote.retry })).toBeInTheDocument()
  })

  /**
   * The confirmation stays mounted between attempts, so a second promotion
   * goes through a dialog that has already confirmed once. It has to send.
   */
  it('really sends the second attempt after a 429 is retried', async () => {
    let sent = 0
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/promote', async ({ request }) => {
        sent += 1
        if (sent === 1) {
          return HttpResponse.json(
            { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
            { status: 429 },
          )
        }
        const body = (await request.json()) as { entries: { key: string; locale: string }[] }
        return HttpResponse.json({
          promotion: 'pr9',
          results: body.entries.map((entry) => ({
            key: entry.key,
            locale: entry.locale,
            status: 'updated',
            version: 2,
            publishStatus: null,
          })),
        })
      }),
    )
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await promote(2)
    await screen.findByText(copy.promote.tooManyPromotions)
    expect(sent).toBe(1)

    await userEvent.click(
      within(screen.getByTestId('promote-refusal')).getByRole('button', {
        name: copy.promote.retry,
      }),
    )
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.promote.confirm }))

    expect(await screen.findByText(copy.promote.promotedInto(2, 'main'))).toBeInTheDocument()
    expect(sent).toBe(2)
  })
})
