import { beforeEach, describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import { usePutDocument } from '@/api/hooks/documents'
import { lakeFieldsQuery, useLakeFields, useLakes } from '@/api/hooks/lakes'
import { usePublish } from '@/api/hooks/publishing'
import { qk } from '@/api/keys'
import { seedLakeWorld } from '../msw/state'
import { renderHookWithProviders } from '../render'

const acme = { project: 'acme', env: 'main' }
const FIELDS = '/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields' as const

beforeEach(() => seedLakeWorld())

describe('the lake listing', () => {
  it('lists lakes from the _lakes/ listing, one per name, sorted by name', async () => {
    const { result } = renderHookWithProviders(() => useLakes('acme', 'main'))
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items.map((item) => item.name)).toEqual([
      'checkout-errors',
      'common-buttons',
      'onboarding',
    ])
    expect(result.current.items[0]).toMatchObject({
      name: 'checkout-errors',
      title: 'Checkout errors',
      version: 2,
      publishedVersion: 1,
    })
    expect(result.current.items[2]).toMatchObject({ title: null, publishedVersion: null })
  })
})

describe('the fields route', () => {
  it('reads a lake’s fields through the fields route', async () => {
    expect(lakeFieldsQuery('acme', 'main', 'checkout-errors').queryKey).toEqual(
      qk.lakeFields('acme', 'main', 'checkout-errors'),
    )
    const { result } = renderHookWithProviders(() =>
      useLakeFields('acme', 'main', 'checkout-errors'),
    )
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const data = result.current.data!
    expect(data).toMatchObject({ name: 'checkout-errors', version: 2, publishedVersion: 1 })
    expect(data.fields.map((f) => f.name)).toEqual(['done', 'cardDeclined', 'expired', 'retry'])

    const [done, cardDeclined, expired, retry] = data.fields
    expect(done).toMatchObject({ key: 'common/done', exists: true, type: 'text' })
    expect(done.locales['uk-UA']).toEqual({ state: 'published', preview: 'Готово' })
    expect(cardDeclined.locales).toEqual({
      'en-US': { state: 'published', preview: 'Card declined' },
      'uk-UA': { state: 'inherited', preview: 'Card declined' },
      'de-DE': { state: 'inherited', preview: 'Card declined' },
    })
    expect(expired).toEqual({
      name: 'expired',
      key: 'errors/expired',
      exists: false,
      type: null,
      title: null,
      locales: {},
    })
    // A draft in the default locale has nothing published to serve anywhere.
    expect(retry.locales).toEqual({
      'en-US': { state: 'draft' },
      'uk-UA': { state: 'missing' },
      'de-DE': { state: 'missing' },
    })
  })

  it('answers a lake that does not exist with the document 404', async () => {
    await expect(
      api.GET(FIELDS, { params: { path: { ...acme, name: 'nope' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'No such document.' })
  })

  it('refuses a name no lake could have', async () => {
    await expect(
      api.GET(FIELDS, { params: { path: { ...acme, name: 'Bad' } } }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Could not read the data lake.',
      fields: {
        name: 'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.',
      },
    })
  })

  it('asks nothing while it is disabled', () => {
    const { result } = renderHookWithProviders(() =>
      useLakeFields('acme', 'main', 'checkout-errors', { enabled: false }),
    )
    expect(result.current.fetchStatus).toBe('idle')
  })
})

describe('what moves a lake’s fields', () => {
  it('refreshes the fields after a copy is saved', async () => {
    const { result } = renderHookWithProviders(() => ({
      fields: useLakeFields('acme', 'main', 'checkout-errors'),
      put: usePutDocument('acme', 'main'),
    }))
    await waitFor(() => expect(result.current.fields.isSuccess).toBe(true))
    expect(result.current.fields.data!.fields[1].locales['uk-UA'].state).toBe('inherited')

    // A translation saved as a draft: delivery still falls back, but the
    // locale now has a row of its own.
    await act(() =>
      result.current.put.mutateAsync({
        key: 'errors/card-declined',
        locale: 'uk-UA',
        body: { type: 'text', content: 'Картку відхилено' },
      }),
    )
    await waitFor(() =>
      expect(result.current.fields.data!.fields[1].locales['uk-UA']).toEqual({
        state: 'draft',
        preview: 'Card declined',
      }),
    )
  })

  it('refreshes the fields after a copy is published', async () => {
    const { result } = renderHookWithProviders(() => ({
      fields: useLakeFields('acme', 'main', 'checkout-errors'),
      put: usePutDocument('acme', 'main'),
      publish: usePublish('acme', 'main'),
    }))
    await waitFor(() => expect(result.current.fields.isSuccess).toBe(true))

    await act(() =>
      result.current.put.mutateAsync({
        key: 'common/done',
        locale: 'uk-UA',
        body: { type: 'text', content: 'Гаразд' },
      }),
    )
    // The preview is what readers get, and a draft has not reached them yet.
    await waitFor(() => expect(result.current.fields.isFetching).toBe(false))
    expect(result.current.fields.data!.fields[0].locales['uk-UA'].preview).toBe('Готово')

    await act(() => result.current.publish.mutateAsync([{ key: 'common/done', locale: 'uk-UA' }]))
    await waitFor(() =>
      expect(result.current.fields.data!.fields[0].locales['uk-UA']).toEqual({
        state: 'published',
        preview: 'Гаразд',
      }),
    )
  })
})
