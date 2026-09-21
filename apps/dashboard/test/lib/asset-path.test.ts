import { describe, expect, it } from 'vitest'
import { assetPath, assetUrlTransform, relativeAssetPath, resolveAssetPath } from '@/lib/asset-path'

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaa'
const origin = window.location.origin

describe('the path a Markdown body names a picture by', () => {
  it('is the delivery route and nothing before it', () => {
    expect(assetPath('acme', ID)).toBe(`/d/v1/acme/assets/${ID}`)
  })
})

describe('resolveAssetPath', () => {
  it('gives the path the origin the API is reached at', () => {
    expect(resolveAssetPath(`/d/v1/acme/assets/${ID}`)).toBe(`${origin}/d/v1/acme/assets/${ID}`)
    expect(resolveAssetPath(`/d/v1/acme/assets/${ID}?w=640`)).toBe(
      `${origin}/d/v1/acme/assets/${ID}?w=640`,
    )
  })

  it('leaves an address that already has one exactly as it is', () => {
    // A body written before this rule, or a picture on somebody else's site.
    for (const src of [
      `https://cdn.example.com/d/v1/acme/assets/${ID}`,
      `${origin}/d/v1/acme/assets/${ID}`,
      `//other.example/d/v1/acme/assets/${ID}`,
      'https://other.example/photo.png',
      'data:image/gif;base64,R0lGOD',
      '/images/logo.png',
      '',
    ]) {
      expect(resolveAssetPath(src)).toBe(src)
    }
  })
})

describe('relativeAssetPath', () => {
  it('takes this deployment’s origin back off a delivery path', () => {
    expect(relativeAssetPath(`${origin}/d/v1/acme/assets/${ID}`)).toBe(`/d/v1/acme/assets/${ID}`)
    expect(relativeAssetPath(`/d/v1/acme/assets/${ID}`)).toBe(`/d/v1/acme/assets/${ID}`)
  })

  it('leaves everything else whole, including this origin’s other paths', () => {
    for (const src of [
      `https://cdn.example.com/d/v1/acme/assets/${ID}`,
      `${origin}/api/v1/projects`,
      'https://other.example/photo.png',
      '/images/logo.png',
    ]) {
      expect(relativeAssetPath(src)).toBe(src)
    }
  })
})

describe('assetUrlTransform', () => {
  it('sanitises first and resolves what survives', () => {
    expect(assetUrlTransform(`/d/v1/acme/assets/${ID}`)).toBe(`${origin}/d/v1/acme/assets/${ID}`)
    // The gate is react-markdown's own, and it is still shut.
    expect(assetUrlTransform('javascript:alert(1)')).toBe('')
  })
})
