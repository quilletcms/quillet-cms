import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import {
  environmentsQuery,
  forgetEnvironment,
  useDeleteEnvironment,
  useUpdateEnvironment,
} from '@/api/hooks/environments'
import { qk } from '@/api/keys'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { renderHookWithProviders } from '../render'

const ENVIRONMENT = '/api/v1/projects/{project}/environments/{env}' as const

/** A key bound to staging, and one that was bound to it and is already gone. */
function keysOnStaging() {
  state.keys.push(
    { ...fx.keyView, id: 'k2', keyId: 'qk_staging', name: 'Staging CI', env: 'staging' },
    {
      ...fx.keyView,
      id: 'k3',
      keyId: 'qk_retired',
      name: 'Old staging',
      env: 'staging',
      revokedAt: fx.project.createdAt,
    },
  )
}

describe('the environment detail handlers', () => {
  it('counts what an environment holds, and no folder’s settings', async () => {
    // The seeded world is `main`'s: eight documents, one of which is the
    // `landing/` folder's `_index` — which the API does not call a document.
    const { data } = await api.GET(ENVIRONMENT, {
      params: { path: { project: 'acme', env: 'main' } },
    })
    expect(data).toMatchObject({ key: 'main', isDefault: true, documents: 11, keys: 0 })
  })

  it('counts a second environment’s documents from what the state says it has', async () => {
    const { data } = await api.GET(ENVIRONMENT, {
      params: { path: { project: 'acme', env: 'staging' } },
    })
    expect(data).toMatchObject({ key: 'staging', name: 'Staging', documents: 42, keys: 0 })
  })

  it('counts only the keys still bound to it', async () => {
    keysOnStaging()
    const { data } = await api.GET(ENVIRONMENT, {
      params: { path: { project: 'acme', env: 'staging' } },
    })
    expect(data?.keys).toBe(1)
  })

  it('404s on an environment the project does not have', async () => {
    await expect(
      api.GET(ENVIRONMENT, { params: { path: { project: 'acme', env: 'nope' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'No such environment.' })
  })

  it('lets anybody count, and only an owner delete', async () => {
    state.role = 'viewer'
    const { data } = await api.GET(ENVIRONMENT, {
      params: { path: { project: 'acme', env: 'staging' } },
    })
    expect(data?.documents).toBe(42)
    await expect(
      api.DELETE(ENVIRONMENT, { params: { path: { project: 'acme', env: 'staging' } } }),
    ).rejects.toMatchObject({ status: 403 })
    expect(state.environments).toHaveLength(2)
  })

  it('refuses to delete the default one, on the field that names it', async () => {
    await expect(
      api.DELETE(ENVIRONMENT, { params: { path: { project: 'acme', env: 'main' } } }),
    ).rejects.toMatchObject({
      status: 422,
      fields: { env: 'The default environment cannot be deleted.' },
    })
    expect(state.environments).toHaveLength(2)
  })

  it('deletes it, revokes the keys bound to it, and says what went', async () => {
    keysOnStaging()
    const { data } = await api.DELETE(ENVIRONMENT, {
      params: { path: { project: 'acme', env: 'staging' } },
    })
    expect(data).toEqual({ deleted: { documents: 42, versions: 42, keys: 1 } })
    expect(state.environments.map((environment) => environment.key)).toEqual(['main'])

    // As the API leaves them: revoked, and no longer naming an environment.
    const revoked = state.keys.find((key) => key.keyId === 'qk_staging')
    expect(revoked?.revokedAt).not.toBeNull()
    expect(revoked?.env).toBeNull()
    // One that was already revoked is not revoked twice, nor counted.
    expect(state.keys.find((key) => key.keyId === 'qk_retired')?.env).toBe('staging')
  })

  it('404s on an environment that was already deleted', async () => {
    await api.DELETE(ENVIRONMENT, { params: { path: { project: 'acme', env: 'staging' } } })
    await expect(
      api.GET(ENVIRONMENT, { params: { path: { project: 'acme', env: 'staging' } } }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

/** The environment keys the cache is holding, in the order the list has them. */
function listedKeys(queryClient: QueryClient): string[] {
  const listed = queryClient.getQueryData<{ key: string }[]>(qk.environments('acme')) ?? []
  return listed.map((environment) => environment.key)
}

describe('useDeleteEnvironment', () => {
  /**
   * Every cached family the deleted environment addressed is dropped, and the
   * identically-shaped entries for the environment that still exists are not:
   * invalidating them instead would refetch a 404 for a page nobody can reach.
   */
  it('forgets what was cached under it, and keeps what was cached under the others', async () => {
    const { result, queryClient } = renderHookWithProviders(() => useDeleteEnvironment('acme'))
    const seeded = [
      qk.environment('acme', 'staging'),
      qk.documents('acme', 'staging', {}),
      qk.document('acme', 'staging', 'landing/hero', 'en-US'),
      qk.folder('acme', 'staging', 'landing/', 'en-US'),
      qk.versions('acme', 'staging', 'landing/hero', 'en-US'),
      qk.schemas('acme', 'staging'),
      qk.references('acme', 'staging', 'landing/hero', 'en-US'),
    ]
    for (const key of seeded) queryClient.setQueryData(key, 'cached')
    queryClient.setQueryData(qk.documents('acme', 'main', {}), 'cached')
    // Through the query rather than by hand: a cache entry written with
    // `setQueryData` alone has no `queryFn`, so nothing can refetch it — which
    // is a property of the test, not of the hook.
    await queryClient.ensureQueryData(environmentsQuery('acme'))
    queryClient.setQueryData(qk.keys('acme'), [])

    await result.current.mutateAsync('staging')

    for (const key of seeded) expect(queryClient.getQueryData(key)).toBeUndefined()
    expect(queryClient.getQueryData(qk.documents('acme', 'main', {}))).toBe('cached')
    // The list is what still exists, so it is refetched rather than dropped:
    // nobody is left with no list at all.
    await waitFor(() => expect(listedKeys(queryClient)).toEqual(['main']))
    // The keys too: the API revokes every key bound to the environment on the
    // way out, so a cached key list is wrong about which keys still work. A
    // mark rather than a request, because the key list has one screen and
    // fetches on its way back onto it.
    expect(queryClient.getQueryState(qk.keys('acme'))?.isInvalidated).toBe(true)
  })

  /**
   * The list is refreshed whether or not anything is watching it.
   *
   * Nothing here renders a component that reads `environmentsQuery`, which is
   * every delete driven from a screen other than the environments panel — and
   * an invalidation with no observer is a mark nobody acts on. The shell route
   * reads the list through `ensureQueryData`, which returns a stale entry
   * without fetching, so the mark alone would leave the environment switcher
   * offering something that is gone.
   */
  it('refreshes the list with nobody watching it', async () => {
    const { result, queryClient } = renderHookWithProviders(() => useDeleteEnvironment('acme'))
    // What the shell route does before any screen under it renders. Nothing
    // observes the query afterwards, which is the whole of the setup.
    await queryClient.ensureQueryData(environmentsQuery('acme'))
    expect(listedKeys(queryClient)).toEqual(['main', 'staging'])

    await result.current.mutateAsync('staging')

    expect(listedKeys(queryClient)).toEqual(['main'])
  })

  it('leaves the cache alone when the delete was refused', async () => {
    const { result, queryClient } = renderHookWithProviders(() => useDeleteEnvironment('acme'))
    queryClient.setQueryData(qk.documents('acme', 'main', {}), 'cached')

    await expect(result.current.mutateAsync('main')).rejects.toMatchObject({ status: 422 })
    expect(queryClient.getQueryData(qk.documents('acme', 'main', {}))).toBe('cached')
  })
})

describe('useUpdateEnvironment', () => {
  it('puts the API’s name cap under the name field', async () => {
    const { result } = renderHookWithProviders(() => useUpdateEnvironment('acme'))
    await expect(
      result.current.mutateAsync({ env: 'staging', body: { name: 'x'.repeat(201) } }),
    ).rejects.toMatchObject({ fields: { name: 'Use at most 200 characters.' } })
  })
})

describe('forgetEnvironment', () => {
  it('drops the detail query too, so a reopened dialog counts again', () => {
    const { queryClient } = renderHookWithProviders(() => null)
    queryClient.setQueryData(qk.environment('acme', 'staging'), 'cached')
    forgetEnvironment(queryClient, 'acme', 'staging')
    expect(queryClient.getQueryData(qk.environment('acme', 'staging'))).toBeUndefined()
  })
})
