import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { copy } from '@/lib/copy'

const ALL = '/p/acme/promote?from=staging'

/** Compares the whole environment and expands one key's diff. */
async function expand(key: string, { unchanged = false } = {}) {
  await renderRoute(ALL)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  if (unchanged) await userEvent.click(screen.getByRole('button', { name: 'Unchanged' }))
  const row = screen.getByRole('checkbox', { name: `${key} (en-US)` }).closest('tr') as HTMLElement
  const button = within(row).getByRole('button', { name: 'Show diff' })
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  return button
}

describe('the promote screen’s row diff', () => {
  it('says it is fetching both sides before it has either', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    )
    await expand('docs/intro')

    // `LoadingState` is a skeleton with the sentence as its accessible name,
    // which is how every other wait in this dashboard says what it is waiting
    // for.
    expect(
      await screen.findByRole('status', { name: copy.promote.loadingBoth }),
    ).toBeInTheDocument()
  })

  it('draws the two bodies side by side once both have landed', async () => {
    await expand('docs/intro')

    // `BodyDiff` names the pair it is; the labels are the environment and the
    // version each side came from (§9.4).
    expect(
      await screen.findByRole('group', { name: 'main · v2 compared with staging · v7' }),
    ).toBeInTheDocument()
  })

  it('offers a retry when a side could not be read', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json({ error: 'internal', message: 'Something broke.' }, { status: 500 }),
      ),
    )
    await expand('docs/intro')

    expect(await screen.findByText(copy.promote.couldNotLoad)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })

  it('says the report is out of date when a side has gone since', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json({ error: 'not_found', message: 'No such document.' }, { status: 404 }),
      ),
    )
    await expand('docs/intro')

    expect(await screen.findByText(copy.promote.changedSince)).toBeInTheDocument()
    // Nothing to retry: the answer is a new compare, not a second read.
    expect(screen.queryByRole('button', { name: copy.tryAgain })).toBeNull()
  })

  it('puts the metadata table above the bodies, and only where it differs', async () => {
    await expand('_schemas/hero', { unchanged: true })

    const metadata = await screen.findByRole('table', { name: 'Metadata' })
    expect(within(metadata).getByRole('rowheader', { name: 'Title' })).toBeInTheDocument()
    for (const field of ['Order', 'Tags', 'Searchable', 'Schema']) {
      expect(within(metadata).getByRole('rowheader', { name: field })).toBeInTheDocument()
    }
    // The one field the two heads disagree about is marked as such.
    const title = within(metadata)
      .getByRole('rowheader', { name: 'Title' })
      .closest('tr') as HTMLElement
    expect(within(title).getByText('differs')).toBeInTheDocument()
  })

  it('has no metadata table on a row whose metadata agrees', async () => {
    await expand('docs/intro')

    await screen.findByRole('group', { name: 'main · v2 compared with staging · v7' })
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Metadata' })).toBeNull())
  })
})
