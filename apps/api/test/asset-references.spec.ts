import {
  accepts,
  assetIdsOf,
  assetUseProblem,
  assetPropertiesOf,
  assetPropertyAt,
  assetRefusal,
  collectAssetReferences,
  isAssetReference,
  notAccepted,
  notOfFamily,
  tooLargeFor,
} from '../src/assets/asset-references'

const ID_A = 'b7k2m9x4q1w8e5r3t6y2u1i8o4'
const ID_B = 'a2b3c4d5e6f7g2h3i4j5k6l7m2'

describe('asset references in a body', () => {
  it.each([
    [{ $asset: ID_A }, true],
    [{ $asset: 'anything' }, true],
    [{ $asset: ID_A, alt: 'x' }, true],
    [{ $asset: ID_A, width: 3 }, false],
    [{ $asset: 5 }, false],
    [{ $ref: 'landing/hero' }, false],
    [[{ $asset: ID_A }], false],
    [null, false],
  ])('isAssetReference(%p) is %s', (value, expected) => {
    expect(isAssetReference(value)).toBe(expected)
  })

  it('walks objects and arrays depth-first, reports every path, and never descends into one', () => {
    const body = {
      hero: { image: { $asset: ID_A } },
      gallery: [{ $asset: ID_B }, { caption: 'x', image: { $asset: ID_A } }],
      link: { $ref: 'pages/other' },
    }
    expect(collectAssetReferences(body)).toEqual([
      {
        path: 'hero.image',
        segments: ['hero', 'image'],
        id: ID_A,
        use: {},
        raw: { $asset: ID_A },
      },
      { path: 'gallery.0', segments: ['gallery', '0'], id: ID_B, use: {}, raw: { $asset: ID_B } },
      {
        path: 'gallery.1.image',
        segments: ['gallery', '1', 'image'],
        id: ID_A,
        use: {},
        raw: { $asset: ID_A },
      },
    ])
    expect(assetIdsOf(collectAssetReferences(body))).toEqual([ID_B, ID_A].sort())
    expect(collectAssetReferences({ $asset: ID_A })).toEqual([
      { path: '', segments: [], id: ID_A, use: {}, raw: { $asset: ID_A } },
    ])
    expect(collectAssetReferences('text')).toEqual([])
  })

  it('keeps a key that holds a dot whole in the segments', () => {
    // `path` is what `_meta.assets` and the references route report, and it is
    // ambiguous by construction; `segments` is what the delivery route writes
    // the resolved asset back by, and it cannot be.
    expect(collectAssetReferences({ 'a.b': { $asset: ID_A } })).toEqual([
      { path: 'a.b', segments: ['a.b'], id: ID_A, use: {}, raw: { $asset: ID_A } },
    ])
  })
})

describe('a use with its own description', () => {
  it('recognises alt, caption and decorative beside $asset', () => {
    expect(
      isAssetReference({ $asset: ID_A, alt: 'A tree', caption: 'Spring', decorative: false }),
    ).toBe(true)
    expect(isAssetReference({ $asset: ID_A, alt: '' })).toBe(true)
    expect(isAssetReference({ $asset: ID_A, decorative: true })).toBe(true)
  })

  it('still refuses any other key', () => {
    expect(isAssetReference({ $asset: ID_A, width: 3 })).toBe(false)
    expect(isAssetReference({ $asset: ID_A, url: 'x' })).toBe(false)
  })

  it('collects the use with the reference', () => {
    const [found] = collectAssetReferences({
      hero: { $asset: ID_A, alt: 'A tree', decorative: false },
    })
    expect(found).toMatchObject({
      path: 'hero',
      segments: ['hero'],
      id: ID_A,
      use: { alt: 'A tree', decorative: false },
    })
  })

  it('records an absent key as absent, not undefined', () => {
    const [found] = collectAssetReferences({ hero: { $asset: ID_A } })
    expect(found.use).toEqual({})
    expect('alt' in found.use).toBe(false)
  })

  it('leaves a key of the wrong kind out of the use, whatever the body holds', () => {
    // The save refuses one; delivery still reads bodies stored before this
    // shape existed, where such an object was ordinary content nobody refused.
    const [found] = collectAssetReferences({ hero: { $asset: ID_A, alt: 3, decorative: 'yes' } })
    expect(found.use).toEqual({})
  })

  it('names the first key holding the wrong kind of value', () => {
    expect(assetUseProblem({ $asset: ID_A, alt: 3 })).toEqual({
      key: 'alt',
      message: 'Enter a description of up to 500 characters.',
    })
    expect(assetUseProblem({ $asset: ID_A, alt: 'x'.repeat(501) })).toEqual({
      key: 'alt',
      message: 'Enter a description of up to 500 characters.',
    })
    expect(assetUseProblem({ $asset: ID_A, caption: null })).toEqual({
      key: 'caption',
      message: 'Enter a caption of up to 500 characters.',
    })
    expect(assetUseProblem({ $asset: ID_A, decorative: 'yes' })).toEqual({
      key: 'decorative',
      message: 'Decorative is either true or false.',
    })
    expect(assetUseProblem({ $asset: ID_A, alt: '', caption: 'c', decorative: true })).toBeNull()
  })
})

describe('asset properties of a schema', () => {
  const CARD = {
    type: 'object',
    properties: {
      thumb: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/png'] } },
    },
  }
  const PAGE = {
    type: 'object',
    properties: {
      hero: { type: 'object', 'x-quillet': { widget: 'image' } },
      clip: { type: 'object', 'x-quillet': { widget: 'video', maxBytes: 64 } },
      brochure: {
        type: 'object',
        'x-quillet': { widget: 'file', accept: ['application/pdf'], maxBytes: 1048576 },
      },
      cards: { type: 'array', items: { $ref: 'card' } },
      more: { type: 'object', 'x-quillet': { widget: 'link' } },
      plain: { type: 'object', properties: { a: { type: 'string' } } },
    },
  }

  it('finds every marked property, through items and bare $refs', async () => {
    const found = await assetPropertiesOf(PAGE, async (name) => (name === 'card' ? CARD : null))
    expect(found).toEqual([
      { path: 'hero', widget: 'image', accept: null, maxBytes: null },
      { path: 'clip', widget: 'video', accept: null, maxBytes: 64 },
      { path: 'brochure', widget: 'file', accept: ['application/pdf'], maxBytes: 1048576 },
      { path: 'cards.*.thumb', widget: 'image', accept: ['image/png'], maxBytes: null },
    ])
    expect(assetPropertyAt(found, 'cards.3.thumb')?.accept).toEqual(['image/png'])
    expect(assetPropertyAt(found, 'plain.a')).toBeNull()
    expect(assetPropertyAt(found, 'hero.nested')).toBeNull()
    // A link is an object widget and holds no file: it is nobody's asset slot.
    expect(assetPropertyAt(found, 'more')).toBeNull()
  })

  it('keeps two components in one block list apart, by the block they are in', async () => {
    const QUOTE = {
      type: 'object',
      properties: { art: { type: 'object', 'x-quillet': { widget: 'image' } } },
    }
    const SNIPPET = {
      type: 'object',
      properties: {
        art: { type: 'object', 'x-quillet': { widget: 'file', accept: ['application/pdf'] } },
      },
    }
    const found = await assetPropertiesOf(
      {
        type: 'object',
        properties: {
          blocks: { type: 'array', items: { oneOf: [{ $ref: 'quote' }, { $ref: 'snippet' }] } },
        },
      },
      async (name) => (name === 'quote' ? QUOTE : name === 'snippet' ? SNIPPET : null),
    )
    const body = { blocks: [{ _component: 'snippet', art: { $asset: ID_A } }] }
    expect(assetPropertyAt(found, 'blocks.0.art', body)?.widget).toBe('file')
    // Nothing says which component it is: the permissive case, not a refusal.
    expect(assetPropertyAt(found, 'blocks.0.art', { blocks: [{ art: {} }] })).toBeNull()
  })

  it.each([
    [['image/*'], 'image/png', true],
    [['image/png', 'image/svg+xml'], 'image/jpeg', false],
    [['application/pdf'], 'application/pdf', true],
    [['image/*'], 'imagex/png', false],
  ])('accepts(%p, %s) is %s', (accept, mime, expected) => {
    expect(accepts(accept, mime)).toBe(expected)
  })

  it('says one sentence per way a target is wrong', () => {
    expect(notOfFamily('sample.pdf', 'image')).toBe('"sample.pdf" is not an image.')
    expect(notOfFamily('sample.pdf', 'video')).toBe('"sample.pdf" is not a video.')
    expect(notAccepted('photo.jpg', ['image/png', 'image/svg+xml'])).toBe(
      '"photo.jpg" is not one of: image/png, image/svg+xml.',
    )
    expect(tooLargeFor('hero.png', 31457280, 10485760)).toBe(
      '"hero.png" is 30 MB; this field allows at most 10 MB.',
    )
  })

  describe('assetRefusal', () => {
    const png = { name: 'pixel.png', mime: 'image/png', size: 90 }
    const pdf = { name: 'sample.pdf', mime: 'application/pdf', size: 125 }
    const mp4 = { name: 'clip.mp4', mime: 'video/mp4', size: 4096 }

    it('checks the family before the list, and the size last', () => {
      // The family is the coarsest thing wrong with it, and the one an author
      // can act on: "not an image" rather than "not one of: image/png".
      expect(assetRefusal({ widget: 'image', accept: ['image/png'], maxBytes: 1 }, pdf)).toBe(
        '"sample.pdf" is not an image.',
      )
      expect(assetRefusal({ widget: 'video', accept: null, maxBytes: null }, pdf)).toBe(
        '"sample.pdf" is not a video.',
      )
      // Right family, wrong type: now the list is what it has to be told.
      expect(assetRefusal({ widget: 'image', accept: ['image/jpeg'], maxBytes: 10000 }, png)).toBe(
        '"pixel.png" is not one of: image/jpeg.',
      )
      // Right type, too big: the only one of the four left.
      expect(assetRefusal({ widget: 'image', accept: ['image/png'], maxBytes: 16 }, png)).toBe(
        '"pixel.png" is 90 B; this field allows at most 16 B.',
      )
    })

    it('lets a `file` slot take any type the project allows, narrowed only by accept', () => {
      expect(assetRefusal({ widget: 'file', accept: null, maxBytes: null }, pdf)).toBeNull()
      expect(assetRefusal({ widget: 'file', accept: null, maxBytes: null }, mp4)).toBeNull()
      expect(
        assetRefusal({ widget: 'file', accept: ['application/pdf'], maxBytes: null }, mp4),
      ).toBe('"clip.mp4" is not one of: application/pdf.')
    })

    it('says nothing about a target that is right', () => {
      expect(assetRefusal({ widget: 'image', accept: ['image/*'], maxBytes: 90 }, png)).toBeNull()
      expect(assetRefusal({ widget: 'video', accept: null, maxBytes: null }, mp4)).toBeNull()
    })
  })
})
