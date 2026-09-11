import { beforeEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import { referencesQuery, useReferences } from '@/api/hooks/references'
import { qk } from '@/api/keys'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderHookWithProviders } from '../render'

const acme = { project: 'acme', env: 'main' }
const REFERENCES = '/api/v1/projects/{project}/envs/{env}/references/{key}' as const
const DOCUMENT = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const

/** A referrer that points at `landing/hero` from two places in one body. */
function seedReferrer(key = 'pages/home', locale = 'en') {
  state.documents.set(
    documentId(key, locale),
    fx.documentView({
      key,
      locale,
      content: { hero: { $ref: 'landing/hero' }, blocks: [{ $ref: 'landing/hero' }] },
    }),
  )
}

describe('the references handler', () => {
  it('names every place a document is referenced from, once per place', async () => {
    seedReferrer()
    const { data } = await api.GET(REFERENCES, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en' } },
    })
    expect(data?.usedBy).toEqual([
      { key: 'pages/home', locale: 'en', path: 'hero' },
      { key: 'pages/home', locale: 'en', path: 'blocks.0' },
    ])
  })

  it('answers with nothing for a key nothing points at', async () => {
    const { data } = await api.GET(REFERENCES, {
      params: { path: { ...acme, key: 'docs/intro' } },
    })
    expect(data?.usedBy).toEqual([])
  })

  it('reads an object with a sibling field as content rather than a reference', async () => {
    state.documents.set(
      documentId('pages/home', 'en'),
      fx.documentView({
        key: 'pages/home',
        content: { hero: { $ref: 'landing/hero', label: 'Spring' } },
      }),
    )
    const { data } = await api.GET(REFERENCES, {
      params: { path: { ...acme, key: 'landing/hero' } },
    })
    expect(data?.usedBy).toEqual([])
  })

  it('reads a schema’s own `$ref` as composition rather than as a reference', async () => {
    state.documents.set(
      documentId('_schemas/page', 'en'),
      fx.documentView({
        key: '_schemas/page',
        title: null,
        content: { type: 'object', properties: { cta: { $ref: 'landing/hero' } } },
      }),
    )
    const { data } = await api.GET(REFERENCES, {
      params: { path: { ...acme, key: 'landing/hero' } },
    })
    expect(data?.usedBy).toEqual([])
  })

  it('lists the referrers by key then locale, whatever locale was asked about', async () => {
    seedReferrer('pages/home', 'en')
    seedReferrer('pages/about', 'de')
    const { data } = await api.GET(REFERENCES, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'de' } },
    })
    expect(data?.usedBy.map((use) => `${use.key}@${use.locale}`)).toEqual([
      'pages/about@de',
      'pages/about@de',
      'pages/home@en',
      'pages/home@en',
    ])
  })

  it('refuses a locale the project does not have', async () => {
    await expect(
      api.GET(REFERENCES, {
        params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'fr' } },
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Could not list the references.',
      fields: { locale: 'This project does not have a fr locale.' },
    })
  })
})

describe('deleting a document something points at', () => {
  beforeEach(() => seedReferrer())

  it('is refused with the referrers named', async () => {
    const response = await fetch(
      `${window.location.origin}/api/v1/projects/acme/envs/main/documents/landing/hero?locale=en`,
      { method: 'DELETE' },
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'in_use',
      message: 'This document is referenced by other documents; remove those references first.',
      usedBy: [{ key: 'pages/home', locale: 'en' }],
    })
    expect(state.documents.has(documentId('landing/hero', 'en'))).toBe(true)
  })

  it('is refused in every locale, because a reference names no locale', async () => {
    await expect(
      api.DELETE(DOCUMENT, {
        params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'de' } },
      }),
    ).rejects.toMatchObject({ status: 409, code: 'in_use' })
  })

  it('goes through once the reference is gone', async () => {
    state.documents.delete(documentId('pages/home', 'en'))
    await api.DELETE(DOCUMENT, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en' } },
    })
    expect(state.documents.has(documentId('landing/hero', 'en'))).toBe(false)
  })

  it('still 404s before it says anything about references', async () => {
    await expect(
      api.DELETE(DOCUMENT, {
        params: { path: { ...acme, key: 'landing/nope' }, query: { locale: 'en' } },
      }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('the references hook', () => {
  it('caches one key’s referrers under the key the factory spells', async () => {
    seedReferrer()
    expect(referencesQuery('acme', 'main', 'landing/hero', 'en').queryKey).toEqual(
      qk.references('acme', 'main', 'landing/hero', 'en'),
    )

    const { result, queryClient } = renderHookWithProviders(() =>
      useReferences('acme', 'main', 'landing/hero', 'en'),
    )
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.usedBy.map((use) => use.path)).toEqual(['hero', 'blocks.0'])
    expect(queryClient.getQueryData(qk.references('acme', 'main', 'landing/hero', 'en'))).toBe(
      result.current.data,
    )
  })

  it('asks nothing while it is disabled', async () => {
    const { result } = renderHookWithProviders(() =>
      useReferences('acme', 'main', 'landing/hero', 'en', { enabled: false }),
    )
    expect(result.current.fetchStatus).toBe('idle')
    expect(result.current.data).toBeUndefined()
  })
})
