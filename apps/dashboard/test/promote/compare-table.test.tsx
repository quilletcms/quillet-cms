import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'
import type { CompareItem } from '../msw/fixtures'

/** The address a compare of `landing/` from staging into main is. */
const SCOPED = `/p/acme/promote?from=staging&scope=${encodeURIComponent(
  JSON.stringify([{ prefix: 'landing/' }]),
)}`

/** The whole environment, which is what the six seeded rows are a report of. */
const ALL = '/p/acme/promote?from=staging'

/** Runs the compare the address describes and waits for its table. */
async function compare(path = ALL) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

/** The row a key is in, by the checkbox that names it. */
function rowOf(key: string, locale = 'en-US'): HTMLElement {
  return screen.getByRole('checkbox', { name: `${key} (${locale})` }).closest('tr') as HTMLElement
}

describe('the promote screen’s results table', () => {
  it('draws a chip with an icon and a word for every status', async () => {
    await compare()

    // The word, so the status is never colour alone…
    expect(within(rowOf('landing/autumn')).getByText('Added')).toBeInTheDocument()
    expect(within(rowOf('docs/intro')).getByText('Changed')).toBeInTheDocument()
    expect(within(rowOf('notes/old_index')).getByText('Removed')).toBeInTheDocument()
    // …and the icon beside it, named for anybody who cannot see it.
    expect(within(rowOf('landing/autumn')).getByRole('img', { name: 'Added' })).toBeInTheDocument()
  })

  it('hides the unchanged rows until the filter is pressed', async () => {
    await compare()

    // `_schemas/hero` is the one `unchanged` row in the report.
    expect(screen.queryByRole('checkbox', { name: '_schemas/hero (en-US)' })).toBeNull()
    const unchanged = screen.getByRole('button', { name: 'Unchanged' })
    expect(unchanged).toHaveAttribute('aria-pressed', 'false')
    for (const name of ['Added', 'Changed', 'Removed']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    }

    await userEvent.click(unchanged)
    expect(
      await screen.findByRole('checkbox', { name: '_schemas/hero (en-US)' }),
    ).toBeInTheDocument()
  })

  it('never selects a removed row with “Select all shown”', async () => {
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all shown' }))

    expect(screen.getByRole('checkbox', { name: 'docs/intro (en-US)' })).toBeChecked()
    // A deletion is chosen on purpose, and only by the item that says so.
    expect(screen.getByRole('checkbox', { name: 'notes/old_index (en-US)' })).not.toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: copy.promote.selectAllRemoved('main') }),
    )
    expect(screen.getByRole('checkbox', { name: 'notes/old_index (en-US)' })).toBeChecked()
  })

  it('marks the rows a promotion cannot simply copy', async () => {
    await compare()

    await userEvent.click(screen.getByRole('button', { name: 'Unchanged' }))
    expect(
      within(rowOf('_schemas/hero')).getByText(copy.promote.metadataDiffers),
    ).toBeInTheDocument()

    const hero = rowOf('landing/spring')
    expect(within(hero).getByText(copy.promote.missingRefs(2))).toBeInTheDocument()

    const conflict = rowOf('notes/re_indexing')
    const sentence = copy.promote.typeConflict('json', 'md', 'main')
    expect(within(conflict).getByText(sentence)).toBeInTheDocument()
    const box = within(conflict).getByRole('checkbox', { name: 'notes/re_indexing (en-US)' })
    expect(box).toHaveAttribute('aria-disabled', 'true')
    expect(box).toHaveAccessibleDescription(sentence)
  })

  it('appends the folders a row’s missing references are in', async () => {
    await compare(SCOPED)

    await userEvent.click(
      within(rowOf('landing/spring')).getByRole('button', { name: copy.promote.addToScope }),
    )

    await waitFor(() =>
      expect(
        screen.getAllByLabelText('Folder').map((input) => (input as HTMLInputElement).value),
      ).toEqual(['landing/', 'promos/']),
    )
  })

  it('counts what has arrived while the report is still draining', async () => {
    // A report far larger than the double's, so the sentence has numbers worth
    // grouping. All but one row `unchanged`, which the filters hide — the count
    // is about what has arrived, not about what is drawn.
    const rows: CompareItem[] = Array.from({ length: 1200 }, (_, i) => ({
      ...state.compare[0],
      key: `bulk/${String(i).padStart(4, '0')}`,
      status: i === 0 ? 'changed' : 'unchanged',
      metadataDiffers: false,
    }))
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', async ({ request }) => {
        const body = (await request.json()) as { cursor?: string | null }
        if (body.cursor) {
          await delay('infinite')
          return HttpResponse.json({})
        }
        return HttpResponse.json({
          from: 'staging',
          to: 'main',
          summary: { added: 0, changed: 1, removed: 0, unchanged: 3399 },
          items: rows,
          nextCursor: 'page-two',
        })
      }),
    )
    await compare()

    const report = await screen.findByTestId('compare-report')
    expect(report).toHaveAttribute('aria-busy', 'true')
    expect(within(report).getByText(copy.promote.loadingOf(1200, 3400))).toBeInTheDocument()
  })

  it('has a sentence for a scope that matched nothing', async () => {
    state.compare = []
    await renderRoute(ALL)
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
    await screen.findByText(copy.promote.nothingToCompare)

    expect(screen.getByText(copy.promote.nothingToCompare)).toBeInTheDocument()
    expect(screen.getByText(copy.promote.nothingInEither('staging', 'main'))).toBeInTheDocument()
  })

  it('has a different sentence, and a way back, for a scope the filters emptied', async () => {
    await compare()

    await userEvent.type(screen.getByLabelText('Filter by key'), 'nothing-matches-this')
    expect(await screen.findByText(copy.promote.noRowsMatch)).toBeInTheDocument()
    expect(screen.getByText(copy.promote.everyRowHidden)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: copy.promote.showAll }))
    expect(await screen.findByRole('checkbox', { name: 'docs/intro (en-US)' })).toBeInTheDocument()
  })

  it('offers the API’s sentence and a retry when the compare failed', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        ),
      ),
    )
    await renderRoute(ALL)
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))

    expect(await screen.findByText('Too many attempts. Try again in a minute.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })

  it('keeps the report a refused re-compare was run over', async () => {
    await compare()
    expect(screen.getByRole('checkbox', { name: 'docs/intro (en-US)' })).toBeInTheDocument()

    // A folder path the API refuses, on a comparison somebody is reading.
    const folder = screen.getByLabelText('Folder')
    await userEvent.type(folder, 'landing')
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))

    await waitFor(() =>
      expect(folder).toHaveAccessibleDescription(
        /Use a folder path ending in a slash, such as docs\/guides\/\./,
      ),
    )
    // The table, its filters and its summary are where they were: a typo in a
    // folder does not cost somebody the comparison they were reading.
    expect(screen.getByRole('checkbox', { name: 'docs/intro (en-US)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unchanged' })).toBeInTheDocument()
    expect(screen.queryByText('Could not compare the environments.')).toBeNull()
  })

  it('replaces the report when the refusal is about the comparison itself', async () => {
    await compare()

    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        ),
      ),
    )
    // A different scope, so this is a second comparison rather than the same
    // one asked for twice.
    await userEvent.type(screen.getByLabelText('Folder'), 'landing/')
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))

    expect(await screen.findByText('Too many attempts. Try again in a minute.')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'docs/intro (en-US)' })).toBeNull()
  })

  it('draws a skeleton table under the real header while the first page is in flight', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    )
    await renderRoute(ALL)
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))

    const table = await screen.findByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    expect(within(table).getAllByTestId('compare-skeleton-row')).toHaveLength(8)
  })
})

describe('draining the report', () => {
  /** One row of a staged page, with only what the table draws off it. */
  function pageRow(key: string): CompareItem {
    return {
      key,
      locale: 'en-US',
      status: 'changed',
      type: 'json',
      targetType: 'json',
      title: key,
      sourceVersion: 2,
      sourceHash: 'a'.repeat(64),
      targetVersion: 1,
      targetHash: 'b'.repeat(64),
      metadataDiffers: false,
      missingRefs: [],
    }
  }

  it('asks for whole pages, so the budget §10 sizes is the budget it spends', async () => {
    // §10's arithmetic is forty pages for twenty thousand documents, which is
    // only true at five hundred rows a page. Left to the route's own default
    // of two hundred the same drain would be a hundred requests (R30).
    const asked: (number | undefined)[] = []
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', async ({ request }) => {
        const body = (await request.json()) as { limit?: number }
        asked.push(body.limit)
        return HttpResponse.json({
          from: 'staging',
          to: 'main',
          summary: { added: 0, changed: 1, removed: 0, unchanged: 0 },
          items: [pageRow('docs/intro')],
          nextCursor: null,
        })
      }),
    )

    await compare()

    expect(asked).toEqual([500])
  })

  it('keeps the pages that landed when a later one is refused', async () => {
    // A 429 on page three of a forty-page drain must not take pages one and
    // two off the screen: the report a person is reading is not made untrue by
    // a page that did not arrive (R30).
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', async ({ request }) => {
        const body = (await request.json()) as { cursor?: string | null }
        const cursor = body.cursor ?? null
        if (cursor === null) {
          return HttpResponse.json({
            from: 'staging',
            to: 'main',
            summary: { added: 0, changed: 6, removed: 0, unchanged: 0 },
            items: [pageRow('docs/a'), pageRow('docs/b')],
            nextCursor: 'page-2',
          })
        }
        if (cursor === 'page-2') {
          return HttpResponse.json({
            from: 'staging',
            to: 'main',
            summary: null,
            items: [pageRow('docs/c'), pageRow('docs/d')],
            nextCursor: 'page-3',
          })
        }
        return HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        )
      }),
    )

    await compare()

    // The four rows of the two pages that landed are still there…
    for (const key of ['docs/a', 'docs/b', 'docs/c', 'docs/d']) {
      expect(await screen.findByRole('checkbox', { name: `${key} (en-US)` })).toBeInTheDocument()
    }
    // …with the API's own sentence over them, and a way to ask again.
    const banner = await screen.findByText('Too many attempts. Try again in a minute.')
    expect(banner).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    // And not the error state, which is for a drain with nothing behind it.
    expect(screen.queryByText(copy.somethingWentWrong)).toBeNull()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('is the error state when the first page is the one that is refused', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429 },
        ),
      ),
    )

    await renderRoute(ALL)
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))

    expect(await screen.findByText('Too many attempts. Try again in a minute.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
