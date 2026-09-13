import { describe, expect, it } from 'vitest'
import { describeAccept, extensionOf, familyOf, TYPE_FILTERS } from '@/lib/mime'

describe('the type filter', () => {
  it('offers the five families of the Media page in order, after "All types"', () => {
    expect(TYPE_FILTERS.map((filter) => filter.label)).toEqual([
      'All types',
      'Images',
      'Documents',
      'Video',
      'Audio',
      'Fonts',
    ])
    expect(TYPE_FILTERS.map((filter) => filter.mime)).toEqual([
      undefined,
      'image/*',
      'application/*',
      'video/*',
      'audio/*',
      'font/*',
    ])
  })

  it.each([
    ['image/svg+xml', 'image'],
    ['application/pdf', 'document'],
    ['video/mp4', 'video'],
    ['audio/mpeg', 'audio'],
    ['font/woff2', 'font'],
    ['text/plain', 'all'],
  ])('files %s under %s', (mime, family) => {
    expect(familyOf(mime)).toBe(family)
  })

  it('names a type by its extension, falling back to the mime subtype', () => {
    expect(extensionOf({ name: 'hero.jpg', mime: 'image/jpeg' })).toBe('JPG')
    expect(extensionOf({ name: 'upload', mime: 'application/pdf' })).toBe('PDF')
    expect(extensionOf({ name: 'logo', mime: 'image/svg+xml' })).toBe('SVG')
    expect(extensionOf({ name: 'x.tar.gz', mime: 'application/gzip' })).toBe('GZ')
  })
})

describe('what the picker says it is showing', () => {
  it.each([
    ['file', undefined, undefined, 'Showing every file in this project.'],
    ['image', undefined, undefined, 'Showing image files.'],
    ['image', ['image/png', 'image/svg+xml'], 10485760, 'Showing PNG and SVG files up to 10 MB.'],
    ['file', ['application/pdf'], undefined, 'Showing PDF files.'],
    ['file', ['image/*', 'video/*'], undefined, 'Showing image and video files.'],
    [
      'file',
      ['image/png', 'image/jpeg', 'image/webp'],
      undefined,
      'Showing PNG, JPEG and WEBP files.',
    ],
    ['file', undefined, 2097152, 'Showing every file in this project up to 2 MB.'],
  ] as const)('%s widget, accept %j, maxBytes %s', (widget, accept, maxBytes, sentence) => {
    expect(describeAccept(widget, accept ? [...accept] : undefined, maxBytes)).toBe(sentence)
  })
})
