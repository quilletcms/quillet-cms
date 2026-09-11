import { describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { useDeleteDocument, usePutDocument } from '@/api/hooks/documents'
import { qk } from '@/api/keys'
import { renderHookWithProviders } from '../render'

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
        locale: 'en',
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

    await act(() => result.current.mutateAsync({ key: 'docs/intro', locale: 'en' }))

    await waitFor(() =>
      expect(queryClient.getQueryState(qk.schemas('acme', 'main'))?.isInvalidated).toBe(true),
    )
  })
})
