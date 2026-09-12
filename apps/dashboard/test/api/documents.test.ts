import { describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useAllDocuments, useDeleteDocument, usePutDocument } from '@/api/hooks/documents'
import { useVersions } from '@/api/hooks/publishing'
import { qk } from '@/api/keys'
import { renderHookWithProviders } from '../render'
import { fx, type DocumentPage } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/**
 * The schemas listing counts documents, so every write to a document is a write
 * to it as well: binding one to `cta`, letting it fall back to the folder's
 * default, or deleting it outright all change a number on that screen.
 */
describe('a write to a document', () => {
  it('invalidates the schemas listing, whose counts it can have changed', async () => {
    const { result, queryClient } = renderHookWithProviders(() => usePutDocument('acme', 'main'))
    queryClient.setQueryData(qk.schemas('acme', 'main'), { items: [] })

    await act(() =>
      result.current.mutateAsync({
        key: 'pages/home',
        locale: 'en-US',
        body: { type: 'json', content: { label: 'Go' }, schema: 'cta' },
      }),
    )

    await waitFor(() =>
      expect(queryClient.getQueryState(qk.schemas('acme', 'main'))?.isInvalidated).toBe(true),
    )
  })

  it('invalidates it on a delete too, for the same reason', async () => {
    const { result, queryClient } = renderHookWithProviders(() => useDeleteDocument('acme', 'main'))
    queryClient.setQueryData(qk.schemas('acme', 'main'), { items: [] })

    await act(() => result.current.mutateAsync({ key: 'docs/intro', locale: 'en-US' }))

    await waitFor(() =>
      expect(queryClient.getQueryState(qk.schemas('acme', 'main'))?.isInvalidated).toBe(true),
    )
  })
})

/**
 * A document's history is read whole, however many pages the API cuts it
 * into: a list of dates is not a list until it has all of them.
 */
describe('a document’s history', () => {
  const id = documentId('docs/intro', 'en-US')

  function history(count: number) {
    state.versions.set(
      id,
      Array.from({ length: count }, (_, i) =>
        fx.versionView({ number: count - i, contentHash: `v${count - i}`, content: '# Intro' }),
      ),
    )
  }

  it('drains every page before it says it has the history', async () => {
    history(120)
    const { result } = renderHookWithProviders(() =>
      useVersions('acme', 'main', 'docs/intro', 'en-US'),
    )

    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items).toHaveLength(120)
    expect(result.current.items[0].number).toBe(120)
    expect(result.current.items.at(-1)?.number).toBe(1)
    // The sheet's variant: numbers and dates, and no bodies to carry.
    expect(result.current.items[0]).not.toHaveProperty('content')
  })

  it('stops draining and reports the failure when a later page fails', async () => {
    history(120)
    const requests: string[] = []
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/versions/*', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        requests.push(cursor ?? 'first')
        // The first page is the double's own; the second is the one that fails.
        if (cursor === null) return undefined
        return HttpResponse.json({ error: 'internal', message: 'Down.' }, { status: 500 })
      }),
    )
    const { result } = renderHookWithProviders(() =>
      useVersions('acme', 'main', 'docs/intro', 'en-US'),
    )

    await waitFor(() => expect(result.current.isError).toBe(true))
    // Settled, and not pending: the screen falls through to its error state,
    // whose Try again is what restarts the drain.
    expect(result.current.isPending).toBe(false)
    // One request for the page that failed — not a storm against a 5xx.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(requests).toEqual(['first', requests[1]])
    expect(requests).toHaveLength(2)
  })

  it('carries the bodies only for the caller that asked', async () => {
    history(3)
    const { result } = renderHookWithProviders(() =>
      useVersions('acme', 'main', 'docs/intro', 'en-US', { bodies: true }),
    )
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items.map((version) => version.content)).toEqual([
      '# Intro',
      '# Intro',
      '# Intro',
    ])
  })
})

/**
 * The tree needs every key under a prefix, and the API pages at a hundred: a
 * listing is drained, not paged through. Staged rather than seeded, because
 * the double answers a listing in one page — the real API does not, and the
 * third page is the one a drain keyed on the wrong facts never asks for.
 */
describe('a listing longer than two pages', () => {
  it('drains every page before it says it has the tree', async () => {
    const pages: Record<string, DocumentPage> = {
      '': { items: [fx.documentView({ key: 'docs/a' })], nextCursor: 'after-a' },
      'after-a': { items: [fx.documentView({ key: 'docs/b' })], nextCursor: 'after-b' },
      'after-b': { items: [fx.documentView({ key: 'docs/c' })], nextCursor: null },
    }
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents', ({ request }) =>
        HttpResponse.json(pages[new URL(request.url).searchParams.get('cursor') ?? '']),
      ),
    )
    const { result } = renderHookWithProviders(() => useAllDocuments('acme', 'main', 'docs/'))

    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items.map((item) => item.key)).toEqual(['docs/a', 'docs/b', 'docs/c'])
  })

  // The tree and the new-document dialog's taken-keys check both mount the
  // root listing, so two effects see every page land at once.
  it('drains a listing once even when two components are watching it', async () => {
    const pages: Record<string, DocumentPage> = {
      '': { items: [fx.documentView({ key: 'docs/a' })], nextCursor: 'after-a' },
      'after-a': { items: [fx.documentView({ key: 'docs/b' })], nextCursor: 'after-b' },
      'after-b': { items: [fx.documentView({ key: 'docs/c' })], nextCursor: null },
    }
    const requests: string[] = []
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor') ?? ''
        requests.push(cursor)
        return HttpResponse.json(pages[cursor])
      }),
    )
    const { result } = renderHookWithProviders(() => ({
      tree: useAllDocuments('acme', 'main', 'docs/'),
      dialog: useAllDocuments('acme', 'main', 'docs/'),
    }))

    await waitFor(() => expect(result.current.tree.isPending).toBe(false))
    await waitFor(() => expect(result.current.dialog.isPending).toBe(false))
    expect(result.current.tree.items.map((item) => item.key)).toEqual([
      'docs/a',
      'docs/b',
      'docs/c',
    ])
    expect(result.current.dialog.items).toEqual(result.current.tree.items)
    // One request per page: the second watcher joins the fetch in flight
    // rather than cancelling it and asking for the same cursor again.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(requests).toEqual(['', 'after-a', 'after-b'])
  })

  it('stops draining and reports the failure when a later page fails', async () => {
    const requests: string[] = []
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        requests.push(cursor ?? 'first')
        if (cursor === null) {
          const page: DocumentPage = {
            items: [fx.documentView({ key: 'docs/a' })],
            nextCursor: 'after-a',
          }
          return HttpResponse.json(page)
        }
        return HttpResponse.json({ error: 'internal', message: 'Down.' }, { status: 500 })
      }),
    )
    const { result } = renderHookWithProviders(() => useAllDocuments('acme', 'main', 'docs/'))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.isPending).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(requests).toEqual(['first', 'after-a'])
  })
})
