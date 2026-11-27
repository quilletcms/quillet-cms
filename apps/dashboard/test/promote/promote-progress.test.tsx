import { describe, expect, it, onTestFinished } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderHookWithProviders, renderRoute, renderWithProviders } from '../render'
import { server } from '../msw/server'
import { seedLakeWorld, state } from '../msw/state'
import { PromoteResults } from '@/components/promote/promote-results'
import { useQuery } from '@tanstack/react-query'
import {
  promotionsQuery,
  usePromotionRun,
  type PromoteEntry,
  type PromotionRun,
} from '@/api/hooks/promotion'
import { useLakeFields } from '@/api/hooks/lakes'
import { copy } from '@/lib/copy'
import type { CompareItem } from '../msw/fixtures'

const ALL = '/p/acme/promote?from=staging'

/** `count` entries in key order, each guarded by a head of its own. */
function entries(count: number): PromoteEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `bulk/${String(i).padStart(4, '0')}`,
    locale: 'en-US',
    baseHash: `hash-${i}`,
  }))
}

/** Records what each chunk was asked to promote, and answers as the API does. */
function recordChunks(chunks: PromoteEntry[][], refuseAt?: number) {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/promote', async ({ request }) => {
      const body = (await request.json()) as { entries: PromoteEntry[]; publish?: boolean }
      chunks.push(body.entries)
      if (refuseAt !== undefined && chunks.length === refuseAt) {
        return HttpResponse.json(
          { error: 'conflict', message: 'Another writer changed these documents; retry.' },
          { status: 409 },
        )
      }
      return HttpResponse.json({
        promotion: `pr${chunks.length}`,
        results: body.entries.map((entry) => ({
          key: entry.key,
          locale: entry.locale,
          status: 'updated',
          version: 2,
          publishStatus: body.publish ? 'published' : null,
        })),
      })
    }),
  )
}

/** A run in whatever state a screen has to draw, without running one. */
function runState(over: Partial<PromotionRun>): PromotionRun {
  return {
    state: 'idle',
    results: [],
    chunk: 0,
    chunks: 0,
    done: 0,
    total: 0,
    publish: false,
    error: null,
    refusedEntries: [],
    run: async () => {},
    reset: () => {},
    ...over,
  }
}

describe('chunking a selection larger than one transaction', () => {
  it('sends it as chunks of 500, in key order, each guarded by its own head', async () => {
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    const { result } = renderHookWithProviders(() => usePromotionRun('acme', 'main'))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(1200), publish: false })
    })

    expect(chunks.map((chunk) => chunk.length)).toEqual([500, 500, 200])
    // One run, one order: every key ascending across the chunk boundaries.
    const sent = chunks.flat().map((entry) => entry.key)
    expect(sent).toEqual([...sent].sort())
    expect(chunks[0][0].baseHash).toBe('hash-0')
    expect(result.current.state).toBe('done')
    expect(result.current.results).toHaveLength(1200)
  })

  it('stops at the first refused chunk and keeps what already landed', async () => {
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks, 3)
    const { result } = renderHookWithProviders(() => usePromotionRun('acme', 'main'))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(1200), publish: false })
    })

    // The third chunk refused, so there is no fourth: a refusal stops the run.
    expect(chunks).toHaveLength(3)
    expect(result.current.state).toBe('refused')
    expect(result.current.chunk).toBe(3)
    expect(result.current.chunks).toBe(3)
    // The two transactions that committed are still the truth.
    expect(result.current.results).toHaveLength(1000)
    expect(result.current.refusedEntries).toHaveLength(200)
  })

  it('puts every _schemas/ document in the first chunk, whatever it sorts after', async () => {
    // `_` is 0x5F and a digit is 0x30, so a folder whose name starts with one
    // sorts *before* `_schemas/` by key alone — and a component that landed in
    // chunk 2 behind six hundred documents bound to it in chunk 1 would have
    // the first chunk refused for a schema the target does not have yet
    // (§8.3, §5.2).
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    const { result } = renderHookWithProviders(() => usePromotionRun('acme', 'main'))

    const bound: PromoteEntry[] = Array.from({ length: 600 }, (_, i) => ({
      key: `2026/${String(i).padStart(4, '0')}`,
      locale: 'en-US',
      baseHash: null,
    }))
    const schema: PromoteEntry = { key: '_schemas/hero', locale: 'en-US', baseHash: null }
    const settings: PromoteEntry = { key: '2026/_index', locale: 'en-US', baseHash: null }

    await act(async () => {
      await result.current.run({
        from: 'staging',
        // Sent in the worst order there is: the component last.
        entries: [...bound, settings, schema],
        publish: false,
      })
    })

    expect(chunks).toHaveLength(2)
    const first = chunks[0].map((entry) => entry.key)
    // §5.2's order: the folder's settings, then the component, then the rest.
    expect(first[0]).toBe('2026/_index')
    expect(first[1]).toBe('_schemas/hero')
    expect(chunks[1].map((entry) => entry.key)).not.toContain('_schemas/hero')
  })

  it("keeps a key's default-locale row in the same or an earlier chunk than its translations, across a 500 boundary", async () => {
    // Lexicographically `de-DE` sorts ahead of `en-US`: 499 keys ahead of
    // `bulk/0499` put its two locales either side of the chunk cut at 500,
    // `de-DE` in chunk one and `en-US` — the default — in chunk two, which is
    // exactly the split `promotionOrder` cannot repair once the two are in
    // different transactions. `defaultLocale` has to undo it before the
    // chunking, not after.
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    const { result } = renderHookWithProviders(() => usePromotionRun('acme', 'main'))

    const filler: PromoteEntry[] = Array.from({ length: 499 }, (_, i) => ({
      key: `bulk/${String(i).padStart(4, '0')}`,
      locale: 'en-US',
      baseHash: `hash-${i}`,
    }))
    const translation: PromoteEntry = { key: 'bulk/0499', locale: 'de-DE', baseHash: null }
    const defaultRow: PromoteEntry = { key: 'bulk/0499', locale: 'en-US', baseHash: null }

    await act(async () => {
      await result.current.run({
        from: 'staging',
        // Sent in the order that would split them without the fix.
        entries: [...filler, translation, defaultRow],
        publish: false,
        defaultLocale: 'en-US',
      })
    })

    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toHaveLength(500)
    expect(chunks[0].at(-1)).toMatchObject({ key: 'bulk/0499', locale: 'en-US' })
    expect(chunks[1][0]).toMatchObject({ key: 'bulk/0499', locale: 'de-DE' })
  })

  it('refetches the audit trail once a run is over, not once a chunk', async () => {
    // The panel is mounted beside the table for the whole run (§9.7), so a
    // refetch per chunk would be forty requests out of the budget §10 sizes
    // for the promotion itself (R31).
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    let listed = 0
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/promotions', () => {
        listed += 1
        return HttpResponse.json({ items: [], nextCursor: null })
      }),
    )
    const { result } = renderHookWithProviders(() => {
      // Mounted exactly as the screen mounts it: the listing is a live query
      // beside the run, which is what makes an invalidation a request.
      useQuery(promotionsQuery('acme', 'main'))
      return usePromotionRun('acme', 'main')
    })
    await waitFor(() => expect(listed).toBe(1))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(1200), publish: false })
    })

    expect(chunks).toHaveLength(3)
    // One more than the mount's own: three chunks, one refetch.
    await waitFor(() => expect(listed).toBe(2))
    await delay(20)
    expect(listed).toBe(2)
  })

  it('refetches every data lake’s fields in the target once a chunk lands', async () => {
    // A promotion can write a copy any lake holds, and the copy does not know
    // which lakes those are.
    seedLakeWorld()
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    let read = 0
    const record = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname.endsWith('/lakes/checkout-errors/fields')) read += 1
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))
    const { result } = renderHookWithProviders(() => {
      useLakeFields('acme', 'main', 'checkout-errors')
      return usePromotionRun('acme', 'main')
    })
    await waitFor(() => expect(read).toBe(1))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(1), publish: false })
    })
    await waitFor(() => expect(read).toBe(2))
  })

  it('refetches the audit trail after a run that stopped, because the chunks before it landed', async () => {
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks, 3)
    let listed = 0
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/promotions', () => {
        listed += 1
        return HttpResponse.json({ items: [], nextCursor: null })
      }),
    )
    const { result } = renderHookWithProviders(() => {
      useQuery(promotionsQuery('acme', 'main'))
      return usePromotionRun('acme', 'main')
    })
    await waitFor(() => expect(listed).toBe(1))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(1200), publish: false })
    })

    expect(result.current.state).toBe('refused')
    await waitFor(() => expect(listed).toBe(2))
  })

  it('sends a selection inside the cap as one transaction', async () => {
    const chunks: PromoteEntry[][] = []
    recordChunks(chunks)
    const { result } = renderHookWithProviders(() => usePromotionRun('acme', 'main'))

    await act(async () => {
      await result.current.run({ from: 'staging', entries: entries(500), publish: false })
    })

    expect(chunks).toHaveLength(1)
  })
})

describe('what a run in progress says', () => {
  it('counts itself on a progressbar', () => {
    renderWithProviders(
      <PromoteResults
        run={runState({ state: 'running', done: 500, total: 1200, chunk: 2, chunks: 3 })}
        to="main"
        onCompareAgain={() => {}}
      />,
    )

    const bar = screen.getByRole('progressbar', { name: copy.promote.promotingOf(500, 1200) })
    expect(bar).toHaveAttribute('aria-valuenow', '500')
    expect(bar).toHaveAttribute('aria-valuemax', '1200')
  })

  it('says where a refused run stopped, and lists what landed below it', () => {
    const landed = entries(3).map((entry) => ({
      key: entry.key,
      locale: entry.locale,
      status: 'updated' as const,
      version: 2,
      publishStatus: null,
    }))
    renderWithProviders(
      <PromoteResults
        run={runState({
          state: 'refused',
          results: landed,
          chunk: 3,
          chunks: 3,
          done: 3,
          total: 5,
          error: null,
        })}
        to="main"
        onCompareAgain={() => {}}
      />,
    )

    expect(screen.getByText(copy.promote.stoppedAt(3, 3, 3, 2))).toBeInTheDocument()
    const list = screen.getByRole('list', { name: copy.promote.promotedInto(3, 'main') })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  })
})

describe('the result list a finished promotion leaves', () => {
  /** A report of `count` promotable rows, as one page. */
  function serveReport(count: number) {
    const rows: CompareItem[] = Array.from({ length: count }, (_, i) => ({
      ...state.compare[1],
      key: `bulk/${String(i).padStart(4, '0')}`,
      targetHash: `hash-${i}`,
    }))
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', () =>
        HttpResponse.json({
          from: 'staging',
          to: 'main',
          summary: { added: 0, changed: count, removed: 0, unchanged: 0 },
          items: rows,
          nextCursor: null,
        }),
      ),
    )
  }

  async function compareAndSelectAll(count: number) {
    await renderRoute(ALL)
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await screen.findByRole('button', { name: copy.promote.promoteCount(count) })
  }

  async function promote(count: number, label: string = copy.promote.confirm) {
    await userEvent.click(screen.getByRole('button', { name: copy.promote.promoteCount(count) }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: label }))
  }

  it('announces the heading and badges the rows that went live', async () => {
    serveReport(2)
    recordChunks([])
    await compareAndSelectAll(2)

    await userEvent.click(screen.getByRole('checkbox', { name: copy.promote.publishAfter }))
    await promote(2, copy.promote.confirmAndPublish)

    const heading = await screen.findByText(copy.promote.promotedInto(2, 'main'))
    // Announced rather than merely drawn: the run is over and nothing else says so.
    expect(heading.closest('[role="status"]')).not.toBeNull()

    const list = screen.getByRole('list', { name: copy.promote.promotedInto(2, 'main') })
    const first = within(list).getAllByRole('listitem')[0]
    expect(within(first).getByText('bulk/0000 (en-US)')).toBeInTheDocument()
    expect(within(first).getByText(copy.promote.outcome('updated'))).toBeInTheDocument()
    expect(within(first).getByText(copy.promote.published)).toBeInTheDocument()
  })

  it('replaces the table, and offers a way back to a fresh comparison', async () => {
    serveReport(2)
    recordChunks([])
    await compareAndSelectAll(2)

    await promote(2)
    await screen.findByText(copy.promote.promotedInto(2, 'main'))

    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: copy.promote.compareAgain }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
  })

  /**
   * The result list is the only record that the run committed anything, so a
   * re-compare must not take it away before there is a report to replace it.
   */
  it('keeps what the run did on screen until the fresh report lands', async () => {
    let compares = 0
    const rows: CompareItem[] = Array.from({ length: 2 }, (_, i) => ({
      ...state.compare[1],
      key: `bulk/${String(i).padStart(4, '0')}`,
      targetHash: `hash-${i}`,
    }))
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/compare', async () => {
        compares += 1
        // The second compare — the one “Compare again” asks for — is held.
        if (compares > 1) await delay('infinite')
        return HttpResponse.json({
          from: 'staging',
          to: 'main',
          summary: { added: 0, changed: 2, removed: 0, unchanged: 0 },
          items: rows,
          nextCursor: null,
        })
      }),
    )
    recordChunks([])
    await compareAndSelectAll(2)
    await promote(2)
    const heading = copy.promote.promotedInto(2, 'main')
    await screen.findByText(heading)

    await userEvent.click(screen.getByRole('button', { name: copy.promote.compareAgain }))

    // Still the record of what landed, because nothing has replaced it yet.
    expect(screen.getByText(heading)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows the progressbar while a run is still in flight', async () => {
    serveReport(2)
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/promote', async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    )
    await compareAndSelectAll(2)

    await promote(2)

    expect(
      await screen.findByRole('progressbar', { name: copy.promote.promotingOf(0, 2) }),
    ).toBeInTheDocument()
  })
})
