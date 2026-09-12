import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import { forgetEnvironment, useDeleteEnvironment } from '@/api/hooks/environments'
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
    expect(data).toMatchObject({ key: 'main', isDefault: true, documents: 7, keys: 0 })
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
      fields: { env: 'The main environment cannot be deleted.' },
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
    queryClient.setQueryData(qk.environments('acme'), [])
    queryClient.setQueryData(qk.keys('acme'), [])

    await result.current.mutateAsync('staging')

    for (const key of seeded) expect(queryClient.getQueryData(key)).toBeUndefined()
    expect(queryClient.getQueryData(qk.documents('acme', 'main', {}))).toBe('cached')
    // The list is what still exists, so it is invalidated rather than dropped:
    // whoever is watching it refetches, and nobody is left with no list at all.
    await waitFor(() =>
      expect(queryClient.getQueryState(qk.environments('acme'))?.isInvalidated).toBe(true),
    )
    expect(queryClient.getQueryData(qk.environments('acme'))).toEqual([])
    // The keys too: the API revokes every key bound to the environment on the
    // way out, so a cached key list is wrong about which keys still work.
    expect(queryClient.getQueryState(qk.keys('acme'))?.isInvalidated).toBe(true)
  })

  it('leaves the cache alone when the delete was refused', async () => {
    const { result, queryClient } = renderHookWithProviders(() => useDeleteEnvironment('acme'))
    queryClient.setQueryData(qk.documents('acme', 'main', {}), 'cached')

    await expect(result.current.mutateAsync('main')).rejects.toMatchObject({ status: 422 })
    expect(queryClient.getQueryData(qk.documents('acme', 'main', {}))).toBe('cached')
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
