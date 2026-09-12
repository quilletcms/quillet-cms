import {
  COMPONENT_KEY,
  MAX_EMBED_DEPTH,
  cycleFrom,
  deepestEmbedder,
  depthOf,
  embedGraphOf,
  withComponent,
  wouldCycle,
  wouldNest,
} from '../src/schemas/composition'

/** `page → section → card`, as three stored bodies. */
const CHAIN = new Map<string, Record<string, unknown>>([
  ['page', { type: 'object', properties: { s: { $ref: 'section' } } }],
  ['section', { type: 'object', properties: { c: { $ref: 'card' } } }],
  ['card', { type: 'object', properties: { label: { type: 'string' } } }],
])

describe('withComponent', () => {
  it('adds an optional `_component` const and leaves everything else alone', () => {
    const body = {
      type: 'object',
      properties: { label: { type: 'string' } },
      required: ['label'],
      additionalProperties: false,
    }
    const compiled = withComponent(body, 'cta') as Record<string, unknown>

    expect(compiled.properties).toEqual({
      [COMPONENT_KEY]: { const: 'cta' },
      label: { type: 'string' },
    })
    // First, so the generated interface leads with the discriminant.
    expect(Object.keys(compiled.properties as object)).toEqual([COMPONENT_KEY, 'label'])
    expect(compiled.required).toEqual(['label'])
    expect(compiled.additionalProperties).toBe(false)
    // A copy: the stored body is never touched.
    expect(body.properties).toEqual({ label: { type: 'string' } })
  })

  it('leaves a body that is not an object schema with properties as it is', () => {
    expect(withComponent({ type: 'string' }, 'odd')).toEqual({ type: 'string' })
  })
})

describe('the embed graph', () => {
  it('reads every bare $ref as an edge, block lists included', () => {
    const graph = embedGraphOf(
      new Map([
        [
          'page',
          {
            type: 'object',
            properties: {
              hero: { $ref: 'hero' },
              sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }, { $ref: 'faq' }] } },
              related: { type: 'object', 'x-quillet': { ref: 'page' } },
            },
          },
        ],
      ]),
    )
    // The reference property is a pointer, not an embedding (§4.3).
    expect(graph.get('page')?.map((edge) => edge.name)).toEqual(['hero', 'cta', 'faq'])
    expect(graph.get('page')?.[1]).toEqual({
      name: 'cta',
      path: ['properties', 'sections', 'items', 'oneOf', '0', '$ref'],
    })
  })

  it('measures a chain from its root and finds its deepest embedder', () => {
    const graph = embedGraphOf(CHAIN)
    expect(depthOf('page', graph)).toBe(2)
    expect(depthOf('card', graph)).toBe(0)
    expect(deepestEmbedder('card', graph)).toBe(2)
    expect(deepestEmbedder('page', graph)).toBe(0)
  })

  it('stops at a cycle rather than counting round it', () => {
    const graph = embedGraphOf(
      new Map([
        ['page', { type: 'object', properties: { s: { $ref: 'section' } } }],
        ['section', { type: 'object', properties: { p: { $ref: 'page' } } }],
      ]),
    )
    expect(cycleFrom('page', graph)).toEqual({
      through: 'section',
      path: ['properties', 's', '$ref'],
    })
    expect(cycleFrom('section', graph)).toEqual({
      through: 'page',
      path: ['properties', 'p', '$ref'],
    })
    expect(depthOf('page', graph)).toBe(Number.POSITIVE_INFINITY)
  })

  it('says nothing about a graph with no cycle', () => {
    expect(cycleFrom('page', embedGraphOf(CHAIN))).toBeNull()
  })

  it('words the two refusals', () => {
    expect(wouldCycle('page', 'section')).toBe('`page` would contain itself through `section`.')
    expect(wouldNest('card', MAX_EMBED_DEPTH + 1)).toBe(
      'Embedding `card` here would nest components 6 levels deep; the limit is 5.',
    )
  })
})
