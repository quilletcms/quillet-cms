import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import {
  useAsset,
  useAssetMaxBytes,
  useAssetReferences,
  useAssets,
  useDeleteAsset,
  useUpdateAsset,
  useUploadAsset,
  variantUrl,
} from '@/api/hooks/assets'
import { formatBytes } from '@/lib/format-bytes'
import { assetId, fx } from '../msw/fixtures'
import { renderHookWithProviders } from '../render'
import { documentId, state } from '../msw/state'

const ASSETS = '/api/v1/projects/{project}/assets'
const ASSET = '/api/v1/projects/{project}/assets/{id}'
const slug = fx.project.slug

/** A multipart upload as the browser sends one, answered by the double. */
async function upload(file: File, alt?: string, visibility?: string) {
  const form = new FormData()
  form.append('file', file)
  if (alt !== undefined) form.append('alt', alt)
  if (visibility !== undefined) form.append('visibility', visibility)
  const response = await fetch(`${window.location.origin}/api/v1/projects/${slug}/assets`, {
    method: 'POST',
    body: form,
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const png = () => new File([fx.pngBytes], 'dot.png', { type: 'image/png' })

describe('the asset double', () => {
  it('lists newest first with the project usage, and pages by cursor', async () => {
    for (let i = 0; i < 3; i++) {
      state.assets.push(
        fx.storedAsset({ name: `extra-${i}.png`, createdAt: `2026-09-1${i}T00:00:00.000Z` }),
      )
    }
    const first = (
      await api.GET(ASSETS, { params: { path: { project: slug }, query: { limit: '2' } } })
    ).data!
    expect(first.items).toHaveLength(2)
    expect(first.items[0].name).toBe('extra-2.png')
    expect(first.usage).toEqual({ bytes: state.assetBytes, quotaBytes: state.quotaBytes })
    expect(first.nextCursor).not.toBeNull()

    const second = (
      await api.GET(ASSETS, {
        params: { path: { project: slug }, query: { limit: '2', cursor: first.nextCursor! } },
      })
    ).data!
    expect(second.items[0].name).toBe('extra-0.png')
  })

  it('filters by name and by type family, and refuses a type that is neither', async () => {
    const pdfs = (
      await api.GET(ASSETS, {
        params: { path: { project: slug }, query: { mime: ['application/*'] } },
      })
    ).data!
    expect(pdfs.items.map((item) => item.mime)).toEqual(['application/pdf'])

    const named = (
      await api.GET(ASSETS, { params: { path: { project: slug }, query: { q: 'DOT' } } })
    ).data!
    expect(named.items.map((item) => item.name)).toEqual(['dot.png'])

    await expect(
      api.GET(ASSETS, { params: { path: { project: slug }, query: { mime: ['png'] } } }),
    ).rejects.toMatchObject({
      status: 422,
      fields: { mime: 'Use a type like image/png, or a family like image/*.' },
    })
  })

  it('answers 200 for bytes the project already holds and 201 with dimensions for new ones', async () => {
    // The seeded dot.png *is* these bytes: the first upload is already a dedup.
    const again = await upload(new File([fx.pngBytes], 'again.png', { type: 'image/png' }))
    expect(again.status).toBe(200)
    expect(again.body.name).toBe('dot.png')

    const other = await upload(
      new File([fx.pngBytes2x2], 'two.png', { type: 'image/png' }),
      'Two dots',
    )
    expect(other.status).toBe(201)
    expect(other.body).toMatchObject({
      name: 'two.png',
      mime: 'image/png',
      width: 2,
      height: 2,
      alt: 'Two dots',
    })
    expect(state.assets.map((asset) => asset.name)).toContain('two.png')
  })

  it('refuses a bad visibility on bytes the project already holds, rather than dedup them', async () => {
    // The seeded dot.png is these bytes; a valid dedup would be a 200. An
    // invalid `visibility` is judged before dedup runs, the same as the API.
    const refused = await upload(png(), undefined, 'bogus')
    expect(refused.status).toBe(422)
    expect(refused.body).toMatchObject({ fields: { visibility: 'Choose public or private.' } })
  })

  it('sniffs the bytes and ignores the declared type and the extension', async () => {
    const exe = await upload(
      new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03])], 'photo.png', {
        type: 'image/png',
      }),
    )
    expect(exe.status).toBe(422)
    expect(exe.body).toMatchObject({
      fields: { file: 'Files of type "application/x-msdownload" are not allowed.' },
    })

    const noise = await upload(
      new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'noise.png', { type: 'image/png' }),
    )
    expect(noise.body).toMatchObject({ fields: { file: 'This file type is not recognised.' } })

    const scripted = await upload(
      new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], 'bad.svg'),
    )
    expect(scripted.body).toMatchObject({
      fields: {
        file: 'This SVG contains scripts, event handlers or external references; remove them first.',
      },
    })
  })

  it('refuses over the cap with 413, over the quota with 409, and too many with 429', async () => {
    state.assetMaxBytes = 4
    const big = await upload(new File([fx.pngBytes2x2], 'big.png'))
    expect(big.status).toBe(413)
    expect(big.body).toEqual({ error: 'payload_too_large', message: 'Files may be at most 4 B.' })

    state.assetMaxBytes = 26214400
    state.quotaBytes = state.assetBytes + 10
    const full = await upload(new File([fx.pngBytes2x2], 'full.png'))
    expect(full.status).toBe(409)
    expect(full.body).toEqual({
      error: 'quota_exceeded',
      message: `This project has used ${formatBytes(state.assetBytes)} of its ${formatBytes(state.quotaBytes)}; delete something first.`,
      usedBytes: state.assetBytes,
      quotaBytes: state.quotaBytes,
    })

    state.quotaBytes = null
    state.uploadsUntilRateLimited = 0
    const limited = await upload(new File([fx.pngBytes2x2], 'later.png'))
    expect(limited.status).toBe(429)
    expect(limited.body).toMatchObject({ error: 'rate_limited' })
  })

  it('patches the name and the alt, refusing an empty name and an over-long alt', async () => {
    const id = state.assets[0].id
    const renamed = (
      await api.PATCH(ASSET, {
        params: { path: { project: slug, id } },
        body: { name: 'renamed.png', alt: null },
      })
    ).data!
    expect(renamed).toMatchObject({ name: 'renamed.png', alt: null })

    await expect(
      api.PATCH(ASSET, { params: { path: { project: slug, id } }, body: { name: '  ' } }),
    ).rejects.toMatchObject({ status: 422, fields: { name: 'Enter a name.' } })
    await expect(
      api.PATCH(ASSET, { params: { path: { project: slug, id } }, body: { alt: 'x'.repeat(501) } }),
    ).rejects.toMatchObject({ status: 422, fields: { alt: 'Use at most 500 characters.' } })
  })

  it('refuses to delete a file a document points at, naming the environment', async () => {
    const id = state.assets[0].id
    state.documents.set(
      documentId('landing/spring', 'en'),
      fx.documentView({ key: 'landing/spring', locale: 'en', content: { hero: { $asset: id } } }),
    )
    await expect(
      api.DELETE(ASSET, { params: { path: { project: slug, id } } }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'in_use',
      message: 'This file is used by documents; remove it from them first.',
      usedBy: [{ env: 'main', key: 'landing/spring', locale: 'en' }],
    })
    const references = (
      await api.GET('/api/v1/projects/{project}/assets/{id}/references', {
        params: { path: { project: slug, id } },
      })
    ).data!
    expect(references.usedBy).toEqual([
      { env: 'main', key: 'landing/spring', locale: 'en', path: 'hero' },
    ])

    state.documents.delete(documentId('landing/spring', 'en'))
    await api.DELETE(ASSET, { params: { path: { project: slug, id } } })
    await expect(api.GET(ASSET, { params: { path: { project: slug, id } } })).rejects.toMatchObject(
      {
        status: 404,
        message: 'No such asset.',
      },
    )
  })

  it('serves the bytes publicly with a year of immutable caching', async () => {
    const asset = state.assets[0]
    state.me = null
    const response = await fetch(asset.url)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(response.headers.get('etag')).toBe(`"${asset.sha256}"`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(fx.pngBytes)
  })
})

describe('the asset hooks', () => {
  it('pages rather than drains, and carries the usage', async () => {
    for (let i = 0; i < 60; i++) state.assets.push(fx.storedAsset({ name: `bulk-${i}.png` }))
    const { result } = renderHookWithProviders(() => useAssets(slug, {}))
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items).toHaveLength(50)
    expect(result.current.hasNextPage).toBe(true)
    expect(result.current.usage?.quotaBytes).toBe(state.quotaBytes)
    result.current.fetchNextPage()
    await waitFor(() => expect(result.current.items).toHaveLength(62))
    expect(result.current.hasNextPage).toBe(false)
  })

  it('uploads through the transport and says whether the file already existed', async () => {
    const { result } = renderHookWithProviders(() => useUploadAsset(slug))
    const existed = await result.current.mutateAsync({ file: png() })
    expect(existed).toMatchObject({ existed: true, asset: { name: 'dot.png' } })
    const fresh = await result.current.mutateAsync({
      file: new File([fx.pngBytes2x2], 'two.png'),
      alt: 'Two',
    })
    expect(fresh).toMatchObject({ existed: false, asset: { name: 'two.png', alt: 'Two' } })
  })

  it('throws the API error for a refused upload', async () => {
    state.assetMaxBytes = 1
    const { result } = renderHookWithProviders(() => useUploadAsset(slug))
    await expect(result.current.mutateAsync({ file: png() })).rejects.toMatchObject({
      status: 413,
      message: 'Files may be at most 1 B.',
    })
  })

  it('sends the search and the type filter as the listing’s own parameters', async () => {
    const { result } = renderHookWithProviders(() =>
      useAssets(slug, { q: 'note', mime: ['application/*'] }),
    )
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items.map((asset) => asset.name)).toEqual(['note.pdf'])
    expect(result.current.hasNextPage).toBe(false)
  })

  it('reads one asset, and reports a missing one as the API’s 404', async () => {
    const id = state.assets[0].id
    const found = renderHookWithProviders(() => useAsset(slug, id))
    await waitFor(() => expect(found.result.current.data?.name).toBe('dot.png'))

    const missing = renderHookWithProviders(() => useAsset(slug, assetId(999)))
    await waitFor(() => expect(missing.result.current.isError).toBe(true))
    expect(missing.result.current.error).toMatchObject({ status: 404, message: 'No such asset.' })
  })

  it('asks for an asset’s referrers only when it is told to', async () => {
    const id = state.assets[0].id
    state.documents.set(
      documentId('landing/spring', 'en'),
      fx.documentView({ key: 'landing/spring', locale: 'en', content: { hero: { $asset: id } } }),
    )
    const off = renderHookWithProviders(() => useAssetReferences(slug, id, { enabled: false }))
    expect(off.result.current.fetchStatus).toBe('idle')

    const on = renderHookWithProviders(() => useAssetReferences(slug, id))
    await waitFor(() => expect(on.result.current.data).toBeDefined())
    expect(on.result.current.data?.usedBy).toEqual([
      { env: 'main', key: 'landing/spring', locale: 'en', path: 'hero' },
    ])
  })

  it('reads the upload cap off the project, and is undefined until it has loaded', async () => {
    state.assetMaxBytes = 1024
    const { result } = renderHookWithProviders(() => useAssetMaxBytes(slug))
    expect(result.current).toBeUndefined()
    await waitFor(() => expect(result.current).toBe(1024))
  })

  it('updates and deletes through the cache', async () => {
    const id = state.assets[0].id
    const update = renderHookWithProviders(() => useUpdateAsset(slug))
    await update.result.current.mutateAsync({ id, body: { alt: 'A dot' } })
    expect(update.queryClient.getQueryData(['asset', slug, id])).toMatchObject({ alt: 'A dot' })

    const remove = renderHookWithProviders(() => useDeleteAsset(slug))
    await remove.result.current.mutateAsync(id)
    expect(state.assets.find((asset) => asset.id === id)).toBeUndefined()
  })
})

describe('variantUrl', () => {
  const asset = fx.assetView({
    url: 'http://cms/d/v1/acme/assets/b7k2m9x4q1w8e5r3t6y2u1i8o4',
    width: 2400,
    height: 1350,
    variants: { widths: [320, 640, 960, 1280, 1920], formats: ['webp', 'avif', 'jpeg', 'png'] },
  })
  it('asks for a width the API offers, never one it would refuse', () => {
    expect(variantUrl(asset, 320, 'webp')).toBe(`${asset.url}?w=320&f=webp`)
    expect(variantUrl(asset, 960, 'webp')).toBe(`${asset.url}?w=960&f=webp`)
    expect(variantUrl(asset, 1000, 'webp')).toBe(`${asset.url}?w=960&f=webp`)
    expect(variantUrl(asset, 100, 'webp')).toBe(`${asset.url}?w=320&f=webp`)
  })
  it('hands back the original where there are no variants', () => {
    expect(variantUrl({ ...asset, variants: null }, 320, 'webp')).toBe(asset.url)
    expect(variantUrl({ ...asset, variants: { widths: [], formats: ['webp'] } }, 320, 'webp')).toBe(
      asset.url,
    )
  })
  it("adds to a private asset's query rather than starting a second one", () => {
    const signed = fx.assetView({
      ...asset,
      visibility: 'private',
      url: `${asset.url}?exp=1900000000&sig=Yk9abc`,
    })
    const parsed = new URL(variantUrl(signed, 320, 'webp'))
    expect(parsed.searchParams.get('exp')).toBe('1900000000')
    expect(parsed.searchParams.get('sig')).toBe('Yk9abc')
    expect(parsed.searchParams.get('w')).toBe('320')
    expect(parsed.searchParams.get('f')).toBe('webp')
  })
})
