import { beforeEach, describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { fx, NOW, type KeyView } from '../msw/fixtures'
import { state } from '../msw/state'

const KEY = '/api/v1/projects/{project}/keys/{keyId}' as const

/** A patch of one key's group, as the dashboard sends it. */
function move(keyId: string, body: unknown) {
  return api.PATCH(KEY, {
    params: { path: { project: 'acme', keyId } },
    body: body as { group: string | null },
  })
}

/** One key of the project, shaped by what the test is about. */
function seedKey(overrides: Partial<KeyView>): KeyView {
  const key = { ...structuredClone(fx.keyView), keyId: 'qk_one', ...overrides }
  state.keys = [key]
  return key
}

const REVOKED = 'A revoked key cannot change group.'
const DELIVERY_ONLY = 'Only a delivery key belongs to an access group.'

/** The keys route's patch, held to the API's branches in the API's order. */
describe('moving a key to an access group', () => {
  beforeEach(() => {
    state.access = { groups: [fx.accessGroup('web')], limits: [] }
  })

  it('answers a CLI key moved to no group with the key, unchanged', async () => {
    seedKey({ kind: 'cli', group: null, groupChangedAt: null })
    const { data } = await move('qk_one', { group: null })
    expect(data).toMatchObject({ keyId: 'qk_one', kind: 'cli', group: null, groupChangedAt: null })
  })

  it('refuses a CLI key a group', async () => {
    seedKey({ kind: 'cli' })
    await expect(move('qk_one', { group: 'web' })).rejects.toMatchObject({
      status: 422,
      fields: { group: DELIVERY_ONLY },
    })
  })

  it('refuses a revoked key before asking what kind it is', async () => {
    for (const group of ['web', null]) {
      seedKey({ kind: 'cli', revokedAt: NOW })
      await expect(move('qk_one', { group })).rejects.toMatchObject({
        status: 422,
        fields: { group: REVOKED },
      })
    }
  })

  it('refuses a group the project does not have before looking for the key', async () => {
    seedKey({ kind: 'delivery' })
    await expect(move('qk_missing', { group: 'nope' })).rejects.toMatchObject({
      status: 422,
      fields: { group: 'No such access group: nope.' },
    })
    await expect(move('qk_missing', { group: null })).rejects.toMatchObject({ status: 404 })
  })

  it('refuses a patch that names no group at all', async () => {
    seedKey({ kind: 'delivery' })
    await expect(move('qk_one', {})).rejects.toMatchObject({
      status: 422,
      fields: { group: 'Enter a group name, or null for none.' },
    })
  })
})
