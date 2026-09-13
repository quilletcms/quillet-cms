import { linkRefsOf, validateLinks } from '../src/schemas/links'
import {
  collectReferences,
  isReference,
  matchesPattern,
  referenceField,
  referenceNameAt,
  referencePropertiesOf,
  refKeysOf,
  type SchemaResolver,
} from '../src/schemas/references'

/** A resolver over a fixed set of schemas, for the walker's `$ref` cases. */
function resolver(schemas: Record<string, Record<string, unknown>>): SchemaResolver {
  return async (name) => schemas[name] ?? null
}

describe('what counts as a reference', () => {
  it('is exactly one string `$ref` and nothing else', () => {
    expect(isReference({ $ref: 'components/hero' })).toBe(true)
    expect(isReference({ $ref: 'a', extra: 1 })).toBe(false)
    expect(isReference({ $ref: 1 })).toBe(false)
    expect(isReference({})).toBe(false)
    expect(isReference(null)).toBe(false)
    expect(isReference(['$ref'])).toBe(false)
    expect(isReference('components/hero')).toBe(false)
  })
})

describe('collecting the references in a body', () => {
  it('walks nested objects and arrays, reporting a dotted path for each', () => {
    expect(
      collectReferences({
        hero: { $ref: 'components/hero-a' },
        blocks: [{ $ref: 'components/cta' }, { inner: { $ref: 'components/faq' } }],
        title: 'Home',
      }),
    ).toEqual([
      { path: 'hero', segments: ['hero'], key: 'components/hero-a' },
      { path: 'blocks.0', segments: ['blocks', '0'], key: 'components/cta' },
      { path: 'blocks.1.inner', segments: ['blocks', '1', 'inner'], key: 'components/faq' },
    ])
  })

  it('keeps a key that holds a dot whole in the segments', () => {
    // The dotted `path` is what a message and a wire field are named by, and it
    // is ambiguous by construction. `segments` is what anything writing back
    // into the body addresses it with, and it cannot be.
    expect(collectReferences({ 'a.b': { $ref: 'components/hero' } })).toEqual([
      { path: 'a.b', segments: ['a.b'], key: 'components/hero' },
    ])
  })

  it('reports every path a key is used at, and dedupes only `refs`', () => {
    const found = collectReferences({
      a: { $ref: 'components/hero' },
      b: { $ref: 'components/hero' },
      c: { $ref: 'components/cta' },
    })
    expect(found.map((reference) => reference.path)).toEqual(['a', 'b', 'c'])
    expect(refKeysOf(found)).toEqual(['components/cta', 'components/hero'])
  })

  it('reports a body that is itself a reference at the root', () => {
    expect(collectReferences({ $ref: 'components/hero' })).toEqual([
      { path: '', segments: [], key: 'components/hero' },
    ])
    // `content.` addresses nothing; the whole body is the field.
    expect(referenceField('')).toBe('content')
    expect(referenceField('blocks.0')).toBe('content.blocks.0')
    // A schema may mark its own root, and the empty path matches it.
    expect(referenceNameAt([{ path: '', ref: 'hero' }], '')).toBe('hero')
  })

  it('ignores a `$ref` that is not a lone string, and keeps walking past it', () => {
    expect(collectReferences({ a: { $ref: 1 }, b: { $ref: 'x', extra: { $ref: 'y' } } })).toEqual([
      { path: 'b.extra', segments: ['b', 'extra'], key: 'y' },
    ])
    expect(collectReferences('a string')).toEqual([])
    expect(collectReferences(null)).toEqual([])
  })
})

describe('matching a content path against a property pattern', () => {
  it('takes `*` for an array index and nothing else', () => {
    expect(matchesPattern('hero', 'hero')).toBe(true)
    expect(matchesPattern('hero', 'cta')).toBe(false)
    expect(matchesPattern('blocks.0', 'blocks.*')).toBe(true)
    expect(matchesPattern('blocks.0.cta', 'blocks.*.cta')).toBe(true)
    expect(matchesPattern('blocks.0', 'blocks')).toBe(false)
    expect(matchesPattern('blocks', 'blocks.*')).toBe(false)
    expect(matchesPattern('blocks.0.1', 'blocks.*.*')).toBe(true)
  })

  it('names the schema a path is typed with, or nothing at all', () => {
    const properties = [
      { path: 'hero', ref: 'hero' },
      { path: 'blocks.*', ref: 'cta' },
    ]
    expect(referenceNameAt(properties, 'hero')).toBe('hero')
    expect(referenceNameAt(properties, 'blocks.3')).toBe('cta')
    expect(referenceNameAt(properties, 'anything')).toBeNull()
  })
})

describe('finding the reference properties of a schema', () => {
  const resolve = resolver({})

  it('reports a property marked with `x-quillet.ref`', async () => {
    expect(
      await referencePropertiesOf(
        {
          type: 'object',
          properties: {
            title: { type: 'string' },
            hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
            any: { type: 'object', 'x-quillet': { ref: '*' } },
          },
        },
        resolve,
      ),
    ).toEqual([
      { path: 'hero', ref: 'hero' },
      { path: 'any', ref: '*' },
    ])
  })

  it('descends into nested objects and array items', async () => {
    expect(
      await referencePropertiesOf(
        {
          type: 'object',
          properties: {
            footer: {
              type: 'object',
              properties: { cta: { type: 'object', 'x-quillet': { ref: 'cta' } } },
            },
            blocks: {
              type: 'array',
              items: { type: 'object', 'x-quillet': { ref: 'block' } },
            },
            rows: {
              type: 'array',
              items: {
                type: 'object',
                properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
              },
            },
          },
        },
        resolve,
      ),
    ).toEqual([
      { path: 'footer.cta', ref: 'cta' },
      { path: 'blocks.*', ref: 'block' },
      { path: 'rows.*.hero', ref: 'hero' },
    ])
  })

  it('takes a `prefixItems` index literally, where `items` takes a wildcard', async () => {
    expect(
      await referencePropertiesOf(
        {
          type: 'object',
          properties: {
            slots: {
              type: 'array',
              prefixItems: [
                { type: 'object', 'x-quillet': { ref: 'hero' } },
                { type: 'object', 'x-quillet': { ref: 'cta' } },
              ],
              items: { type: 'object', 'x-quillet': { ref: 'block' } },
            },
          },
        },
        resolve,
      ),
    ).toEqual([
      { path: 'slots.0', ref: 'hero' },
      { path: 'slots.1', ref: 'cta' },
      { path: 'slots.*', ref: 'block' },
    ])
  })

  it('offers the named slot before the wildcard that would also match it', async () => {
    const properties = await referencePropertiesOf(
      {
        type: 'object',
        properties: {
          slots: {
            type: 'array',
            prefixItems: [{ type: 'object', 'x-quillet': { ref: 'hero' } }],
            items: { type: 'object', 'x-quillet': { ref: 'block' } },
          },
        },
      },
      resolve,
    )
    // `items` describes the elements past the prefix, so slot 0 is a hero and
    // everything after it is a block.
    expect(referenceNameAt(properties, 'slots.0')).toBe('hero')
    expect(referenceNameAt(properties, 'slots.1')).toBe('block')
  })

  it('follows a bare `$ref` through the resolver it is given', async () => {
    const resolved = await referencePropertiesOf(
      { type: 'object', properties: { footer: { $ref: 'footer' } } },
      resolver({
        footer: {
          type: 'object',
          properties: { cta: { type: 'object', 'x-quillet': { ref: 'cta' } } },
        },
      }),
    )
    expect(resolved).toEqual([{ path: 'footer.cta', ref: 'cta' }])
  })

  it('resolves an in-schema `#/$defs` pointer against the schema being walked', async () => {
    expect(
      await referencePropertiesOf(
        {
          type: 'object',
          properties: {
            hero: { $ref: '#/$defs/heroRef' },
            rows: { type: 'array', items: { $ref: '#/$defs/row' } },
          },
          $defs: {
            heroRef: { type: 'object', 'x-quillet': { ref: 'hero' } },
            row: {
              type: 'object',
              properties: { cta: { type: 'object', 'x-quillet': { ref: 'cta' } } },
            },
          },
        },
        resolve,
      ),
    ).toEqual([
      { path: 'hero', ref: 'hero' },
      { path: 'rows.*.cta', ref: 'cta' },
    ])
  })

  it('points each schema’s `#/$defs` at its own root, and cuts a pointer cycle', async () => {
    const resolved = await referencePropertiesOf(
      { type: 'object', properties: { footer: { $ref: 'footer' } }, $defs: { box: {} } },
      resolver({
        footer: {
          type: 'object',
          properties: {
            box: { $ref: '#/$defs/box' },
            deep: { $ref: '#/$defs/deep' },
          },
          $defs: {
            box: { type: 'object', 'x-quillet': { ref: 'cta' } },
            // Points at itself: one pass, then the cycle guard stops it.
            deep: { type: 'object', properties: { again: { $ref: '#/$defs/deep' } } },
          },
        },
      }),
    )
    expect(resolved).toEqual([{ path: 'footer.box', ref: 'cta' }])
  })

  it('ignores a pointer that names nothing', async () => {
    expect(
      await referencePropertiesOf(
        { type: 'object', properties: { gone: { $ref: '#/$defs/nowhere' } } },
        resolve,
      ),
    ).toEqual([])
  })

  it('survives a schema that references itself, and one that is missing', async () => {
    const page: Record<string, unknown> = {
      type: 'object',
      properties: {
        hero: { type: 'object', 'x-quillet': { ref: 'hero' } },
        child: { $ref: 'page' },
        gone: { $ref: 'nowhere' },
      },
    }
    expect(await referencePropertiesOf(page, resolver({ page }))).toEqual([
      { path: 'hero', ref: 'hero' },
      { path: 'child.hero', ref: 'hero' },
    ])
  })

  it('is empty for a schema with nothing marked, and for one that is not an object', async () => {
    expect(await referencePropertiesOf({ type: 'object', properties: {} }, resolve)).toEqual([])
    expect(await referencePropertiesOf({ type: 'string' }, resolve)).toEqual([])
  })
})

describe('links', () => {
  const patterns = ['cta.link', 'sections.*.link']

  it('accepts exactly one of href and ref, with an optional label', () => {
    expect(
      validateLinks(
        { cta: { link: { label: 'Shop', href: 'https://example.test' } } },
        patterns,
        'a',
      ),
    ).toBeNull()
    expect(validateLinks({ cta: { link: { ref: 'support/contact' } } }, patterns, 'a')).toBeNull()
  })

  it('refuses neither, both, and a scheme outside the four', () => {
    expect(validateLinks({ cta: { link: {} } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A link needs either `href` or `ref`.',
    })
    expect(
      validateLinks({ cta: { link: { href: 'https://x.test', ref: 'a/b' } } }, patterns, 'a'),
    ).toEqual({ 'content.cta.link': 'A link needs either `href` or `ref`.' })
    expect(validateLinks({ cta: { link: { href: 'javascript:x' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Use an http, https, mailto or tel address.',
    })
    expect(validateLinks({ cta: { link: { href: 'not a url' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Use an http, https, mailto or tel address.',
    })
  })

  it('bounds the label and refuses a shape that is not a link at all', () => {
    expect(
      validateLinks(
        { cta: { link: { href: 'https://x.test', label: 'x'.repeat(201) } } },
        patterns,
        'a',
      ),
    ).toEqual({ 'content.cta.link': 'Use at most 200 characters in a link label.' })
    expect(validateLinks({ cta: { link: 'https://x.test' } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A link is an object with a label and either an href or a ref.',
    })
    expect(
      validateLinks({ cta: { link: { href: 'https://x.test', extra: 1 } } }, patterns, 'a'),
    ).toEqual({
      'content.cta.link': 'A link is an object with a label and either an href or a ref.',
    })
  })

  it('refuses a ref the reference rules refuse, on the link’s own path', () => {
    expect(validateLinks({ cta: { link: { ref: 'a' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A document cannot reference itself.',
    })
    expect(validateLinks({ cta: { link: { ref: '_schemas/hero' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Reserved documents cannot be referenced.',
    })
  })

  it('collects every link ref as a reference, with the link’s path', () => {
    expect(
      linkRefsOf(
        {
          cta: { link: { ref: 'support/contact' } },
          sections: [{ link: { href: 'https://x.test' } }, { link: { ref: 'support/faq' } }],
        },
        patterns,
      ),
    ).toEqual([
      { path: 'cta.link', segments: ['cta', 'link'], key: 'support/contact' },
      { path: 'sections.1.link', segments: ['sections', '1', 'link'], key: 'support/faq' },
    ])
  })
})

describe('a link inside a block list', () => {
  const patterns = [{ path: 'blocks.*.more', branches: [{ at: 'blocks.*', name: 'quote' }] }]

  it('is checked and collected only in the block that declares it', () => {
    const body = {
      blocks: [
        { _component: 'quote', more: { ref: 'support/contact' } },
        // `snippet.more` is a plain string at the same path: not a link, and
        // refusing it would be a refusal for a field nobody declared.
        { _component: 'snippet', more: 'plain' },
      ],
    }
    expect(validateLinks(body, patterns, 'a')).toBeNull()
    expect(linkRefsOf(body, patterns)).toEqual([
      { path: 'blocks.0.more', segments: ['blocks', '0', 'more'], key: 'support/contact' },
    ])
  })

  it('refuses nothing in a block that names no component', () => {
    expect(validateLinks({ blocks: [{ more: 'plain' }] }, patterns, 'a')).toBeNull()
    expect(linkRefsOf({ blocks: [{ more: { ref: 'x/y' } }] }, patterns)).toEqual([])
  })
})
