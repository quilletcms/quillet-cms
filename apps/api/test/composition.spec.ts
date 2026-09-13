import {
  COMPONENT_KEY,
  COMPONENT_ON_GROUP,
  MAX_EMBED_DEPTH,
  cycleFrom,
  deepestEmbedder,
  depthOf,
  embedGraphOf,
  strayComponentsAt,
  withComponent,
  withNamedBlocks,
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
    // A placeholder for a name nothing has been saved under: no type, so no
    // `properties` either — ajv's `strictTypes` refuses to compile one.
    expect(withComponent({}, 'missing')).toEqual({})
  })

  it('gives a component with no fields a discriminant anyway', () => {
    // Legal — `type: "object"` is all a schema document must be — and without
    // the marker a block of a several-component list could never name itself.
    expect(withComponent({ type: 'object', additionalProperties: false }, 'spacer')).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: { _component: { const: 'spacer' } },
    })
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

  it('allows two paths that converge on one component', () => {
    // A diamond is not a cycle: `left` and `right` both embed `card`, which is
    // one component reached twice rather than one component containing itself.
    const graph = embedGraphOf(
      new Map([
        ['page', { type: 'object', properties: { l: { $ref: 'left' }, r: { $ref: 'right' } } }],
        ['left', { type: 'object', properties: { c: { $ref: 'card' } } }],
        ['right', { type: 'object', properties: { c: { $ref: 'card' } } }],
        ['card', { type: 'object', properties: { label: { type: 'string' } } }],
      ]),
    )
    expect(cycleFrom('page', graph)).toBeNull()
    expect(depthOf('page', graph)).toBe(2)
    expect(deepestEmbedder('card', graph)).toBe(2)
  })

  it('measures a wide graph in the time a narrow one takes', () => {
    // Six components, each naming the next forty times over — every one of them
    // legal, and together a tree of 40^5 distinct *paths*. A walk that
    // enumerated paths rather than components would hold the event loop for
    // seconds here and for minutes at the ~3,170 refs `MAX_SCHEMA_BYTES`
    // admits, inside the write transaction, for every tenant on the pod.
    const FAN = 40
    const LEVELS = 6
    const bodies = new Map<string, Record<string, unknown>>()
    for (let level = 0; level < LEVELS; level++) {
      const properties: Record<string, unknown> = {}
      if (level + 1 < LEVELS) {
        for (let edge = 0; edge < FAN; edge++) {
          properties[`ref${edge}`] = { $ref: `wide${level + 1}` }
        }
      } else {
        properties.leaf = { type: 'string' }
      }
      bodies.set(`wide${level}`, { type: 'object', properties })
    }
    const graph = embedGraphOf(bodies)

    const started = Date.now()
    expect(depthOf('wide0', graph)).toBe(LEVELS - 1)
    expect(deepestEmbedder(`wide${LEVELS - 1}`, graph)).toBe(LEVELS - 1)
    expect(cycleFrom('wide0', graph)).toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('words the two refusals', () => {
    expect(wouldCycle('page', 'section')).toBe('`page` would contain itself through `section`.')
    expect(wouldNest('card', MAX_EMBED_DEPTH + 1)).toBe(
      'Embedding `card` here would nest components 6 levels deep; the limit is 5.',
    )
  })
})

describe('a stray `_component` in a body', () => {
  const groups = ['address', 'rows.*', 'rows.*.inner']

  it('is refused at the group that carries it, wherever the group sits', () => {
    expect(
      strayComponentsAt(
        {
          address: { _component: 'address', city: 'Berlin' },
          rows: [{ label: 'One' }, { _component: 'row', inner: { _component: 'inner' } }],
        },
        groups,
      ),
    ).toEqual({
      'content.address._component': COMPONENT_ON_GROUP,
      'content.rows.1._component': COMPONENT_ON_GROUP,
      'content.rows.1.inner._component': COMPONENT_ON_GROUP,
    })
  })

  it('says nothing about the root, a component, or a group without one', () => {
    // The root and every component root carry `_component` by injection
    // (§4.2), so neither is in the group list at all.
    expect(
      strayComponentsAt({ _component: 'page', address: { city: 'Berlin' } }, groups),
    ).toBeNull()
    expect(strayComponentsAt({ cta: { _component: 'cta' } }, groups)).toBeNull()
    expect(strayComponentsAt({ address: { city: 'Berlin' } }, groups)).toBeNull()
    expect(strayComponentsAt({ address: { _component: 'a' } }, [])).toBeNull()
  })

  it('ignores a group the body did not put an object at', () => {
    expect(strayComponentsAt({ address: 'Berlin', rows: 'none' }, groups)).toBeNull()
  })
})

describe('withNamedBlocks', () => {
  const listOf = (...names: string[]) => ({
    type: 'object',
    properties: {
      blocks: { type: 'array', items: { oneOf: names.map((name) => ({ $ref: name })) } },
    },
  })

  it('requires the marker where a list names several components', () => {
    expect(withNamedBlocks(listOf('quote', 'snippet'))).toEqual({
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: {
            oneOf: [
              // `type` and the `const` because ajv will not compile a
              // `required` for a property the branch itself never declares.
              {
                $ref: 'quote',
                type: 'object',
                properties: { [COMPONENT_KEY]: { const: 'quote' } },
                required: [COMPONENT_KEY],
              },
              {
                $ref: 'snippet',
                type: 'object',
                properties: { [COMPONENT_KEY]: { const: 'snippet' } },
                required: [COMPONENT_KEY],
              },
            ],
          },
        },
      },
    })
  })

  it('leaves a list of one component alone: there is nothing to tell apart', () => {
    expect(withNamedBlocks(listOf('quote'))).toEqual(listOf('quote'))
  })

  it('leaves a `oneOf` that is not a list of components alone', () => {
    const either = {
      type: 'object',
      properties: {
        either: { oneOf: [{ type: 'string' }, { type: 'object', properties: {} }] },
      },
    }
    expect(withNamedBlocks(either)).toEqual(either)
  })

  it('reaches a list inside a `$defs`, and copies rather than rewrites', () => {
    const body = {
      type: 'object',
      properties: { rows: { $ref: '#/$defs/row' } },
      $defs: {
        row: { type: 'array', items: { oneOf: [{ $ref: 'a' }, { $ref: 'b' }] } },
      },
    }
    const compiled = withNamedBlocks(body) as { $defs: { row: { items: { oneOf: unknown[] } } } }
    expect(compiled.$defs.row.items.oneOf).toEqual([
      {
        $ref: 'a',
        type: 'object',
        properties: { [COMPONENT_KEY]: { const: 'a' } },
        required: [COMPONENT_KEY],
      },
      {
        $ref: 'b',
        type: 'object',
        properties: { [COMPONENT_KEY]: { const: 'b' } },
        required: [COMPONENT_KEY],
      },
    ])
    // The stored body is what the author wrote, and `BLOCKS_BY_NAME` keeps it
    // to bare names: the requirement exists only in the compiled copy.
    expect(body.$defs.row.items.oneOf).toEqual([{ $ref: 'a' }, { $ref: 'b' }])
  })
})
