import { beforeEach, describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import { ApiError } from '@/api/errors'
import { usePutDocument } from '@/api/hooks/documents'
import { lakeFieldsQuery, useLakeFields, useLakes } from '@/api/hooks/lakes'
import { usePublish } from '@/api/hooks/publishing'
import { qk } from '@/api/keys'
import { fx } from '../msw/fixtures'
import { documentId, seedLakeWorld, seedNestedLake, state } from '../msw/state'
import { renderHookWithProviders } from '../render'

const acme = { project: 'acme', env: 'main' }
const FIELDS = '/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields' as const

/** A lake row written straight into the double, published as it is. */
function seedLake(name: string, content: unknown) {
  const key = `_lakes/${name}`
  state.documents.set(
    documentId(key, 'en-US'),
    fx.documentView({ key, title: null, content, publishedVersion: 1 }),
  )
}

/** A copy published in the default locale only. */
function seedCopy(key: string, type: 'json' | 'text', content: unknown) {
  state.documents.set(
    documentId(key, 'en-US'),
    fx.documentView({ key, type, title: 'Copy', content, publishedVersion: 1 }),
  )
}

/** The fields of `name`, as the route answers them. */
async function fieldsOf(name: string) {
  const { data } = await api.GET(FIELDS, { params: { path: { ...acme, name } } })
  return data!.fields
}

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

  it('does not list the folder’s own _index as a lake', async () => {
    seedLake('_index', { title: 'Lakes' })
    const { result } = renderHookWithProviders(() => useLakes('acme', 'main'))
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items.map((item) => item.name)).toEqual([
      'checkout-errors',
      'common-buttons',
      'onboarding',
    ])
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

  it('reads a nested lake’s fields by path, in stored order', async () => {
    seedNestedLake()
    expect((await fieldsOf('site')).map((f) => f.name)).toEqual([
      'errors.card-declined',
      'done',
      'general.buttons.add',
    ])
  })

  it('answers a lake that does not exist with the document 404', async () => {
    await expect(
      api.GET(FIELDS, { params: { path: { ...acme, name: 'nope' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'No such document.' })
  })

  it('refuses a name no lake could have', async () => {
    // `_index` among them: `_lakes/_index` is the folder's settings.
    for (const name of ['Bad', '_index']) {
      await expect(api.GET(FIELDS, { params: { path: { ...acme, name } } })).rejects.toMatchObject({
        status: 422,
        message: 'Could not read the data lake.',
        fields: {
          name: 'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.',
        },
      })
    }
  })

  it('reports a key a lake cannot hold as no copy, even where a row has that key', async () => {
    // All three are seeded rows: a schema, another lake and a folder's settings.
    seedLake('reserved', {
      schema: { $ref: '_schemas/hero' },
      lake: { $ref: '_lakes/common-buttons' },
      settings: { $ref: 'landing/_index' },
      broken: { $ref: 'Not a key' },
    })
    const nothing = { exists: false, type: null, title: null, locales: {} }
    expect(await fieldsOf('reserved')).toEqual([
      { name: 'schema', key: '_schemas/hero', ...nothing },
      { name: 'lake', key: '_lakes/common-buttons', ...nothing },
      { name: 'settings', key: 'landing/_index', ...nothing },
      { name: 'broken', key: 'Not a key', ...nothing },
    ])
  })

  it('leaves a malformed entry out of the answer', async () => {
    seedLake('mixed', {
      'bad..name': { $ref: 'common/done' },
      extra: { $ref: 'common/done', label: 'Done' },
      plain: 'Done',
      ok: { $ref: 'common/done' },
    })
    expect((await fieldsOf('mixed')).map((f) => f.name)).toEqual(['ok'])
  })

  it('gives no preview for a json copy, whatever its state', async () => {
    seedCopy('blocks/banner', 'json', { title: 'Sale' })
    seedLake('blocks', { banner: { $ref: 'blocks/banner' } })
    const [banner] = await fieldsOf('blocks')
    expect(banner).toMatchObject({ exists: true, type: 'json' })
    expect(banner.locales).toEqual({
      'en-US': { state: 'published' },
      'uk-UA': { state: 'inherited' },
      'de-DE': { state: 'inherited' },
    })
  })

  it('trims a text preview and cuts it to 120 characters', async () => {
    const long = 'Я'.repeat(130)
    seedCopy('copy/long', 'text', `  ${long}  `)
    seedLake('long', { long: { $ref: 'copy/long' } })
    const [field] = await fieldsOf('long')
    expect(field.locales['en-US']).toEqual({ state: 'published', preview: 'Я'.repeat(120) })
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

describe('the double’s lake write rules', () => {
  const ref = (key: string) => ({ $ref: key })
  const COULD_NOT_SAVE = 'Could not save the document.'

  /** Writes `content` as `_lakes/site` through the dashboard's own hook: the refusal, or `null`. */
  async function putLake(content: unknown): Promise<unknown> {
    const { result } = renderHookWithProviders(() => usePutDocument('acme', 'main'))
    let refusal: unknown = null
    await act(async () => {
      refusal = await result.current
        .mutateAsync({ key: '_lakes/site', locale: 'en-US', body: { type: 'json', content } })
        .then(
          () => null,
          (error: unknown) => error,
        )
    })
    return refusal
  }

  /** The fields of the refusal a write of `content` gets, exactly. */
  async function refusalOf(content: unknown): Promise<Record<string, string>> {
    const error = await putLake(content)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 422, message: COULD_NOT_SAVE })
    return (error as ApiError).fields
  }

  it('refuses a clash at the longer path, naming both', async () => {
    expect(
      await refusalOf({
        errors: ref('common/done'),
        'errors.card-declined': ref('errors/card-declined'),
      }),
    ).toEqual({
      'content.errors.card-declined':
        '"errors.card-declined" is inside "errors", which is already a copy. A path is a copy or a group, not both.',
    })
    expect(state.documents.has(documentId('_lakes/site', 'en-US'))).toBe(false)
  })

  it('refuses a name that is not a path, and a __proto__ segment, at that path', async () => {
    const body: unknown = JSON.parse(
      JSON.stringify({
        ok: ref('common/done'),
        'a..b': ref('common/done'),
        'a.b.c.d.e.f.g.h.i': ref('common/done'),
        ['a'.repeat(257)]: ref('common/done'),
      }).replace('{', '{"x.__proto__":{"$ref":"common/done"},'),
    )
    expect(await refusalOf(body)).toEqual({
      'content.x.__proto__': '"__proto__" is reserved; choose another name for that segment.',
      'content.a..b':
        'Use letters, numbers, dashes and underscores, in segments joined by dots — such as errors.card-declined.',
      'content.a.b.c.d.e.f.g.h.i': 'A path has at most 8 segments.',
      [`content.${'a'.repeat(257)}`]: 'A path is at most 256 characters.',
    })
  })

  it('names the nearest copy in a chain', async () => {
    const inside = (path: string, copy: string) =>
      `"${path}" is inside "${copy}", which is already a copy. A path is a copy or a group, not both.`
    expect(await refusalOf({ 'a.b.c': ref('x/c'), a: ref('x/a'), 'a.b': ref('x/b') })).toEqual({
      'content.a.b': inside('a.b', 'a'),
      'content.a.b.c': inside('a.b.c', 'a.b'),
    })
  })

  it('accepts a nested lake and a 1.4.0 lake', async () => {
    const nested = {
      'errors.card-declined': ref('errors/card-declined'),
      done: ref('common/done'),
      'general.buttons.add': ref('general/buttons/add'),
    }
    expect(await putLake(nested)).toBeNull()
    const stored = state.documents.get(documentId('_lakes/site', 'en-US'))!.content
    expect(stored).toEqual(nested)
    expect(Object.keys(stored as object)).toEqual(Object.keys(nested))

    const flat = { done: ref('common/done'), cardDeclined: ref('errors/card-declined') }
    expect(await putLake(flat)).toBeNull()
    const again = state.documents.get(documentId('_lakes/site', 'en-US'))!.content
    expect(Object.keys(again as object)).toEqual(['done', 'cardDeclined'])
  })
})
