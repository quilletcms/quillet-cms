import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { useMintPreviewToken } from '@/api/hooks/preview'
import { renderHookWithProviders } from '../render'
import { state } from '../msw/state'

describe('the preview-token hook', () => {
  it('mints a token and hands back the composed url', async () => {
    const { result } = renderHookWithProviders(() => useMintPreviewToken('acme', 'staging'))
    const minted = await result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' })
    const url = new URL(minted.url)
    expect(url.origin + url.pathname).toBe('https://staging.example.com/api/preview')
    expect(url.searchParams.get('token')).toBe(minted.token)
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
  })

  it('surfaces the API’s `_form` sentence when the environment has no URL', async () => {
    const { result } = renderHookWithProviders(() => useMintPreviewToken('acme', 'main'))
    await expect(
      result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Could not open the preview.') })
  })

  // The token opens unpublished content for fifteen minutes: it is handed to
  // whoever asked and kept nowhere. `gcTime: 0` is what makes that true of the
  // mutation's own settled state as well, which otherwise holds the response
  // for five minutes after the dialog that asked for it has gone.
  it('keeps the token out of every cache', async () => {
    const { result, queryClient, unmount } = renderHookWithProviders(() =>
      useMintPreviewToken('acme', 'staging'),
    )
    const minted = await result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' })
    expect(minted.token).toMatch(/^qp_/)
    // Nothing was written to a query, because nothing on the server changed.
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    // And the mutation lets go of its answer the moment the dialog that asked
    // for it goes away: `gcTime: 0`, rather than the default five minutes of a
    // settled mutation sitting in memory holding a live token.
    unmount()
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0))
  })

  it('refuses past the minute’s thirty mints', async () => {
    state.previewMintsLeft = 0
    const { result } = renderHookWithProviders(() => useMintPreviewToken('acme', 'staging'))
    await expect(
      result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' }),
    ).rejects.toMatchObject({ message: 'Too many attempts. Try again in a minute.' })
  })

  // The limiter is a guard on the real route, not a line in its handler: it
  // fires before anything the body says, so `main` — which has no preview URL
  // at all — is still a 429 rather than the `_form` 422 it would otherwise be.
  it('is rate-limited before it is told the environment has no URL', async () => {
    state.previewMintsLeft = 0
    const { result } = renderHookWithProviders(() => useMintPreviewToken('acme', 'main'))
    await expect(
      result.current.mutateAsync({ key: 'landing/hero', locale: 'en-US' }),
    ).rejects.toMatchObject({ status: 429 })
  })

  it('is a 404 for a key the environment does not have', async () => {
    const { result } = renderHookWithProviders(() => useMintPreviewToken('acme', 'staging'))
    await expect(
      result.current.mutateAsync({ key: 'nothing/here', locale: 'en-US' }),
    ).rejects.toMatchObject({ message: 'No such document.' })
  })
})
