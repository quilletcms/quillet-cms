import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import {
  schemasQuery,
  typesUrl,
  useDownloadTypes,
  useComponent,
  useSchemas,
  useValidateSchema,
} from '@/api/hooks/schemas'
import { qk } from '@/api/keys'
import { fx } from '../msw/fixtures'
import { documentId, resetFixtures, state } from '../msw/state'
import { renderHookWithProviders } from '../render'

const acme = { project: 'acme', env: 'main' }
const SCHEMAS = '/api/v1/projects/{project}/envs/{env}/schemas' as const
const VALIDATE = '/api/v1/projects/{project}/envs/{env}/schemas/{name}/validate' as const
const DOCUMENT = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const

describe('the schema handlers', () => {
  it('lists every schema in name order, with its versions and its usage', async () => {
    const { data } = await api.GET(SCHEMAS, { params: { path: acme } })
    // `landing/` hands its documents `hero`, so both locales of `landing/hero`
    // count; `cta` is a draft nobody has bound anything to yet.
    expect(data?.items).toEqual([
      {
        name: 'cta',
        version: 1,
        publishedVersion: null,
        documents: 0,
        title: null,
        fields: 2,
        embeds: [],
        singleton: false,
        page: false,
      },
      {
        name: 'hero',
        version: 2,
        publishedVersion: 1,
        documents: 2,
        title: null,
        fields: 2,
        embeds: [],
        singleton: false,
        page: false,
      },
      // The one component with a field for every §8 rule: it embeds `hero` and
      // `cta`, and `landing/spring` is an instance of it in both locales — one
      // by its own row, one by the key that row binds.
      {
        name: 'page',
        version: 1,
        publishedVersion: null,
        documents: 2,
        title: 'Page',
        fields: 5,
        embeds: ['cta', 'hero'],
        singleton: false,
        page: false,
      },
      {
        name: 'settings',
        version: 1,
        publishedVersion: null,
        documents: 0,
        title: 'Settings',
        fields: 1,
        embeds: [],
        singleton: true,
        page: false,
      },
    ])
  })

  it('counts a binding the document names itself', async () => {
    state.documents.set(
      documentId('pages/home', 'en-US'),
      fx.documentView({ key: 'pages/home', schema: 'cta', content: { label: 'Go' } }),
    )
    const { data } = await api.GET(SCHEMAS, { params: { path: acme } })
    expect(data?.items.find((item) => item.name === 'cta')?.documents).toBe(1)
  })

  it('counts no schema document and no folder settings', async () => {
    // `_schemas/hero` and `landing/_index` are json documents under a folder
    // with a default, and neither has a body a schema describes.
    const { data } = await api.GET(SCHEMAS, { params: { path: acme } })
    expect(data?.items.reduce((total, item) => total + item.documents, 0)).toBe(4)
  })

  it('validates every document the schema is in force for, in key order', async () => {
    const { data } = await api.POST(VALIDATE, { params: { path: { ...acme, name: 'hero' } } })
    expect(data?.results).toEqual([
      { key: 'landing/hero', locale: 'de-DE', valid: true, fields: {}, preview: null },
      { key: 'landing/hero', locale: 'en-US', valid: true, fields: {}, preview: null },
    ])
  })

  it('names a failing field the way the API does', async () => {
    state.documents.set(
      documentId('landing/hero', 'en-US'),
      fx.documentView({ content: { subtitle: 7 } }),
    )
    const { data } = await api.POST(VALIDATE, { params: { path: { ...acme, name: 'hero' } } })
    expect(data?.results.find((result) => result.locale === 'en-US')).toEqual({
      key: 'landing/hero',
      locale: 'en-US',
      valid: false,
      fields: { 'content.title': 'Missing `title`.', 'content.subtitle': 'Must be a string.' },
      preview: null,
    })
  })

  it('names a field the schema does not allow', async () => {
    state.documents.set(
      documentId('landing/hero', 'en-US'),
      fx.documentView({ content: { title: 'Hello', tagline: 'Extra' } }),
    )
    const { data } = await api.POST(VALIDATE, { params: { path: { ...acme, name: 'hero' } } })
    expect(data?.results.find((result) => result.locale === 'en-US')).toEqual({
      key: 'landing/hero',
      locale: 'en-US',
      valid: false,
      fields: { 'content.tagline': 'Unknown field `tagline`.' },
      preview: null,
    })
  })

  it('skips what was never published when asked about what is live', async () => {
    const empty = await api.POST(VALIDATE, {
      params: { path: { ...acme, name: 'hero' }, query: { mode: 'published' } },
    })
    expect(empty.data?.results).toEqual([])

    const id = documentId('landing/hero', 'en-US')
    state.documents.set(id, { ...state.documents.get(id)!, publishedVersion: 1 })
    const live = await api.POST(VALIDATE, {
      params: { path: { ...acme, name: 'hero' }, query: { mode: 'published' } },
    })
    expect(live.data?.results).toEqual([
      { key: 'landing/hero', locale: 'en-US', valid: true, fields: {}, preview: null },
    ])
  })

  it('refuses to report on a schema that is not live yet', async () => {
    await expect(
      api.POST(VALIDATE, {
        params: { path: { ...acme, name: 'cta' }, query: { mode: 'published' } },
      }),
    ).rejects.toMatchObject({
      status: 422,
      fields: { schema: 'Publish the schema "cta" first.' },
    })
  })

  it('404s on a name the environment does not hold', async () => {
    await expect(
      api.POST(VALIDATE, { params: { path: { ...acme, name: 'nope' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' })
  })

  it('serves the types as text, with an ETag a second read spends a 304 on', async () => {
    const response = await fetch(typesUrl('acme', 'main'))
    expect(response.headers.get('content-type')).toContain('text/plain')
    const etag = response.headers.get('etag')
    expect(etag).toBeTruthy()

    const text = await response.text()
    // Published by default: `cta` is a draft and has no type in this file.
    expect(text).toContain('export interface Hero')
    expect(text).not.toContain('export interface Cta')
    expect(text).toContain('export type Ref<T>')

    const again = await fetch(typesUrl('acme', 'main'), { headers: { 'if-none-match': etag! } })
    expect(again.status).toBe(304)
  })

  it('types the drafts too when asked, under an ETag of its own', async () => {
    const published = await fetch(typesUrl('acme', 'main'))
    const draft = await fetch(typesUrl('acme', 'main', true))
    expect(await draft.text()).toContain('export interface Cta')
    expect(draft.headers.get('etag')).not.toBe(published.headers.get('etag'))
  })

  it('takes a schema on a write and answers with the binding it made', async () => {
    const named = await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      // A body `cta` accepts: the binding is measured on the same write.
      body: { type: 'json', content: { label: 'Hi' }, schema: 'cta' },
    })
    expect(named.data).toMatchObject({
      schema: 'cta',
      effectiveSchema: 'cta',
      schemaSource: 'document',
    })

    const inherited = await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { title: 'Hi again' }, schema: null },
    })
    expect(inherited.data).toMatchObject({
      schema: null,
      effectiveSchema: 'hero',
      schemaSource: 'folder',
    })
  })

  it('derives a document’s preview from the schema in force, as the API does', async () => {
    // The schema names a preview field, the way the builder writes one (§2.1).
    await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: '_schemas/hero' }, query: { locale: 'en-US' } },
      body: {
        type: 'json',
        content: { ...structuredClone(fx.heroSchema), 'x-quillet': { preview: 'title' } },
      },
    })

    const saved = await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { title: '  Everything is 20% off  ' } },
    })
    expect(saved.data?.preview).toBe('Everything is 20% off')

    // Cut to 120, and `null` for a field the body leaves empty.
    const long = await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { title: 'x'.repeat(200) } },
    })
    expect(long.data?.preview).toHaveLength(120)

    const empty = await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { title: '' } },
    })
    expect(empty.data?.preview).toBeNull()
  })

  it('reports a component’s title, field count, embeds and singleton flag', async () => {
    await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: '_schemas/page' }, query: { locale: 'en-US' } },
      body: {
        type: 'json',
        title: 'From the metadata',
        content: {
          type: 'object',
          title: 'Page',
          properties: { hero: { $ref: 'hero' }, cta: { $ref: 'cta' } },
          'x-quillet': { singleton: true },
        },
      },
    })
    const { data } = await api.GET(SCHEMAS, { params: { path: acme } })
    // The body's own title wins over the document's metadata (§8.3).
    expect(data?.items.find((item) => item.name === 'page')).toMatchObject({
      title: 'Page',
      fields: 2,
      embeds: ['cta', 'hero'],
      singleton: true,
    })
  })

  it('rebinds a folder’s documents when its `_index` names another default', async () => {
    await api.PUT(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/_index' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { defaultSchema: 'cta' } },
    })
    const { data } = await api.GET(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
    })
    expect(data).toMatchObject({ effectiveSchema: 'cta', schemaSource: 'folder' })
  })

  it('keeps the folder default when a translation of its `_index` is deleted', async () => {
    // A folder's settings live in the default locale; deleting some other
    // locale's copy of the document says nothing about what the folder wants.
    state.documents.set(
      documentId('landing/_index', 'de-DE'),
      fx.documentView({ key: 'landing/_index', locale: 'de-DE', title: null, content: {} }),
    )
    await api.DELETE(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/_index' }, query: { locale: 'de-DE' } },
    })
    expect(state.folderDefaults.get('landing/')).toBe('hero')

    await api.DELETE(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/_index' }, query: { locale: 'en-US' } },
    })
    expect(state.folderDefaults.has('landing/')).toBe(false)
  })

  it('reports no effective schema for a folder’s own settings', async () => {
    const { data } = await api.GET(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/_index' }, query: { locale: 'en-US' } },
    })
    expect(data).toMatchObject({ schema: null, effectiveSchema: null, schemaSource: null })
  })
})

describe('resetFixtures, on the schema world', () => {
  it('puts a folder default a test arranged back where it was', async () => {
    state.folderDefaults.set('docs/', 'cta')
    state.folderDefaults.delete('landing/')

    resetFixtures()

    expect([...state.folderDefaults]).toEqual([['landing/', 'hero']])
    // And the fixtures read the same map, so a document minted after the reset
    // inherits again.
    expect(fx.documentView()).toMatchObject({ effectiveSchema: 'hero', schemaSource: 'folder' })
  })

  it('seeds a schema document from a copy of the fixture body', async () => {
    const hero = state.documents.get(documentId('_schemas/hero', 'en-US'))!
    // Same schema, its own object: a handler that wrote through this body would
    // otherwise edit the fixture every later test is seeded from.
    expect(hero.content).toEqual(fx.heroSchema)
    expect(hero.content).not.toBe(fx.heroSchema)
  })
})

describe('the schema hooks', () => {
  it('caches the listing under the key the factory spells', async () => {
    expect(schemasQuery('acme', 'main').queryKey).toEqual(qk.schemas('acme', 'main'))

    const { result, queryClient } = renderHookWithProviders(() => useSchemas('acme', 'main'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items.map((item) => item.name)).toEqual([
      'cta',
      'hero',
      'page',
      'settings',
    ])
    expect(queryClient.getQueryData(qk.schemas('acme', 'main'))).toBe(result.current.data)
  })

  it('validates one schema, in the mode it was asked for', async () => {
    const id = documentId('landing/hero', 'en-US')
    state.documents.set(id, { ...state.documents.get(id)!, publishedVersion: 1 })

    const { result } = renderHookWithProviders(() => useValidateSchema('acme', 'main'))
    const current = await act(() => result.current.mutateAsync({ name: 'hero' }))
    expect(current.results).toHaveLength(2)

    const live = await act(() => result.current.mutateAsync({ name: 'hero', mode: 'published' }))
    expect(live.results.map((entry) => entry.locale)).toEqual(['en-US'])
  })

  it('carries a refusal through as an ApiError', async () => {
    const { result } = renderHookWithProviders(() => useValidateSchema('acme', 'main'))
    await expect(act(() => result.current.mutateAsync({ name: 'nope' }))).rejects.toMatchObject({
      status: 404,
      name: 'ApiError',
    })
  })

  it('spells the types URL, drafts and all', () => {
    expect(typesUrl('acme', 'main')).toBe(
      `${window.location.origin}/api/v1/projects/acme/envs/main/types`,
    )
    expect(typesUrl('acme', 'main', true)).toBe(
      `${window.location.origin}/api/v1/projects/acme/envs/main/types?draft=1`,
    )
  })
})

describe('downloading the types', () => {
  const originals = {
    create: URL.createObjectURL as ((blob: Blob) => string) | undefined,
    revoke: URL.revokeObjectURL as ((url: string) => void) | undefined,
  }

  afterEach(() => {
    URL.createObjectURL = originals.create!
    URL.revokeObjectURL = originals.revoke!
    vi.restoreAllMocks()
  })

  it('hands the file to the browser as a blob URL on an anchor', async () => {
    const blobs: Blob[] = []
    const order: string[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      return 'blob:types'
    })
    URL.revokeObjectURL = vi.fn(() => order.push('revoke'))

    const clicked: { href: string; download: string; attached: boolean }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      order.push('click')
      clicked.push({
        href: this.getAttribute('href') ?? '',
        download: this.download,
        attached: this.isConnected,
      })
    })

    const { result } = renderHookWithProviders(() => useDownloadTypes())
    await act(() => result.current.mutateAsync({ slug: 'acme', env: 'main', draft: true }))

    expect(await blobs[0].text()).toContain('export interface Schemas')
    expect(clicked).toEqual([
      { href: 'blob:types', download: 'quillet-acme-main.draft.d.ts', attached: true },
    ])
    expect(document.querySelector('a[download]')).toBeNull()
    // Handed over and then let go of — the URL holds the blob alive until it
    // is — but not in the same tick as the click, which cancels the download in
    // Firefox and Safari. `waitFor` because that makes it a later turn.
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:types'))
    expect(order).toEqual(['click', 'revoke'])
  })

  it('raises a failure rather than downloading an error page', async () => {
    state.me = null
    const { result } = renderHookWithProviders(() => useDownloadTypes())
    await expect(
      act(() => result.current.mutateAsync({ slug: 'acme', env: 'main' })),
    ).rejects.toMatchObject({ status: 401, name: 'ApiError' })
  })
})

describe('useComponent', () => {
  it('finds one component in the environment’s listing', async () => {
    const { result } = renderHookWithProviders(() => useComponent('acme', 'main', 'page'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.summary).toMatchObject({
      name: 'page',
      title: 'Page',
      fields: 5,
      embeds: ['cta', 'hero'],
      singleton: false,
    })
  })

  it('says nothing for a name this environment does not hold, once there is an answer', async () => {
    // `undefined` while it loads and `undefined` after: the query's own flags
    // are what tell "not found" from "not yet", which is why they come through.
    const { result } = renderHookWithProviders(() => useComponent('acme', 'main', 'nope'))
    expect(result.current.summary).toBeUndefined()
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.summary).toBeUndefined()
  })
})

describe('qk.instances', () => {
  it('is its own key, so invalidating a listing does not drop it', () => {
    expect(qk.instances('acme', 'main', 'page')).toEqual(['instances', 'acme', 'main', 'page'])
    expect(qk.instances('acme', 'main', 'page')).not.toEqual(qk.schemas('acme', 'main'))
  })
})
