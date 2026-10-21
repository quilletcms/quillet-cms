import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

const ALL = '/p/acme/promote?from=staging'

/** The panel, once its listing has answered. */
async function panel() {
  await renderRoute(ALL)
  const region = await screen.findByRole('region', { name: copy.promote.recentInto('Main') })
  await waitFor(() =>
    expect(
      within(region).queryByRole('status', { name: 'Loading the recent promotions' }),
    ).toBeNull(),
  )
  return region
}

describe('recent promotions', () => {
  it('is open by default, and can be collapsed', async () => {
    await panel()

    const toggle = screen.getByRole('button', { name: copy.promote.recentInto('Main') })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('reads a promotion as one line: when, who, from where, and what it did', async () => {
    const list = within(await panel()).getByRole('list')
    const row = within(list).getAllByRole('listitem')[0]

    expect(within(row).getByText(copy.promote.at('2026-09-12T09:14:00.000Z'))).toBeInTheDocument()
    expect(within(row).getByText('you')).toBeInTheDocument()
    // The environment key is mono wherever it is named (§9), so the sentence
    // is spread over two elements and the row is what carries it.
    expect(row).toHaveTextContent('from staging')
    expect(within(row).getByText('staging')).toBeInTheDocument()
    expect(
      within(row).getByText(copy.promote.promotionCounts({ created: 3, updated: 10, deleted: 1 })),
    ).toBeInTheDocument()
    expect(within(row).getByText('published')).toBeInTheDocument()
  })

  it('reads a clone by its source and its size instead', async () => {
    state.promotions = [
      {
        ...state.promotions[1],
        to: 'main',
        from: 'staging',
        counts: {
          created: 3410,
          updated: 0,
          unchanged: 0,
          deleted: 0,
          notFound: 0,
          published: 3410,
        },
      },
    ]
    const list = within(await panel()).getByRole('list')

    expect(within(list).getByText(copy.promote.clonedFrom('staging', 3410))).toBeInTheDocument()
  })

  it('opens the record’s own entries in a sheet', async () => {
    const list = within(await panel()).getByRole('list')
    await userEvent.click(within(list).getAllByRole('button')[0])

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('landing/hero (en-US)')).toBeInTheDocument()
    expect(within(sheet).getByText(copy.promote.outcome('updated'))).toBeInTheDocument()
    expect(within(sheet).getAllByText(copy.promote.published).length).toBeGreaterThan(0)
  })

  it('has a sentence for an environment nothing has been promoted into', async () => {
    state.promotions = []
    await panel()

    expect(screen.getByText(copy.promote.noPromotionsYet)).toBeInTheDocument()
    expect(screen.getByText(copy.promote.promotionsListedHere('Main'))).toBeInTheDocument()
  })

  it('draws three skeleton rows while the listing is on its way', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/promotions', async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    )
    await renderRoute(ALL)

    expect(
      await screen.findByRole('status', { name: 'Loading the recent promotions' }),
    ).toBeInTheDocument()
  })

  it('offers the API’s sentence and a retry when the listing failed', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/promotions', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        ),
      ),
    )
    await renderRoute(ALL)

    expect(await screen.findByText('Too many attempts. Try again in a minute.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })
})
