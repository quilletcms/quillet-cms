import {
  descendSchema,
  matchesIn,
  pathsWithWidget,
  propertyPathsOf,
  sharedPathsOf,
  wholePathsOf,
  type SchemaPath,
} from '../src/schemas/schema-paths'

/** `cta`, which every case below resolves by name. */
const CTA: Record<string, unknown> = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
}

const resolve = async (name: string) => (name === 'cta' ? CTA : null)

/** The paths, sorted, so a case reads as a set rather than as a walk order. */
async function pathsOf(schema: unknown): Promise<SchemaPath[]> {
  const found = await propertyPathsOf(schema, resolve)
  return [...found].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

describe('propertyPathsOf', () => {
  it('reports every leaf with what the schema says about it', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          headline: { type: 'string' },
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          shot: { type: 'object', 'x-quillet': { widget: 'image' } },
          more: { type: 'object', 'x-quillet': { widget: 'link' } },
          related: { type: 'object', 'x-quillet': { ref: 'cta' } },
        },
      }),
    ).toEqual([
      { path: 'body', widget: 'richtext', translatable: true },
      { path: 'headline', translatable: true },
      { path: 'more', widget: 'link', translatable: true },
      { path: 'related', ref: 'cta', translatable: true },
      { path: 'shot', widget: 'image', translatable: true },
      { path: 'sku', translatable: false },
    ])
  })

  it('descends a group and an embedded component, and wildcards an array', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          address: {
            type: 'object',
            properties: { city: { type: 'string', 'x-quillet': { translatable: false } } },
          },
          cta: { $ref: 'cta' },
          sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } },
        },
      }),
    ).toEqual([
      { path: 'address.city', translatable: false },
      { path: 'cta.label', translatable: true },
      { path: 'cta.link', widget: 'link', translatable: true },
      { path: 'cta.prose', widget: 'richtext', translatable: true },
      { path: 'sections.*.label', translatable: true },
      { path: 'sections.*.link', widget: 'link', translatable: true },
      { path: 'sections.*.prose', widget: 'richtext', translatable: true },
    ])
  })

  it('makes a shared group share every field under it', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          specs: {
            type: 'object',
            'x-quillet': { translatable: false },
            properties: { weight: { type: 'string' }, depth: { type: 'string' } },
          },
        },
      }),
    ).toEqual([
      { path: 'specs.depth', translatable: false },
      { path: 'specs.weight', translatable: false },
    ])
  })

  it('stops at a component already open on the path', async () => {
    // `cta` embedding itself cannot be saved (§4.3); a body stored before that
    // rule existed still has to produce a finite answer.
    const selfish: Record<string, unknown> = {
      type: 'object',
      properties: { inner: { $ref: 'loop' }, label: { type: 'string' } },
    }
    const paths = await propertyPathsOf(selfish, async (name) => (name === 'loop' ? selfish : null))
    expect(paths.map((entry) => entry.path).sort()).toEqual(['inner.label', 'label'])
  })

  it('carries the placeholders a template field declares', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          greeting: {
            type: 'string',
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          },
        },
      }),
    ).toEqual([
      { path: 'greeting', widget: 'template', placeholders: ['name'], translatable: true },
    ])
    // None declared is a template that takes none, and says so.
    expect(
      await pathsOf({
        type: 'object',
        properties: { greeting: { type: 'string', 'x-quillet': { widget: 'template' } } },
      }),
    ).toEqual([{ path: 'greeting', widget: 'template', placeholders: [], translatable: true }])
  })

  it('carries the placeholders a plural field declares, as one value with no forms below it', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
          seats: { type: 'object', 'x-quillet': { widget: 'plural' } },
        },
      }),
    ).toEqual([
      { path: 'items', widget: 'plural', placeholders: ['count'], translatable: true },
      { path: 'seats', widget: 'plural', placeholders: [], translatable: true },
    ])
  })

  it('picks out the paths of one widget', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          a: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          cta: { $ref: 'cta' },
        },
      },
      resolve,
    )
    expect(pathsWithWidget(paths, 'richtext')).toEqual([{ path: 'a' }, { path: 'cta.prose' }])
    expect(pathsWithWidget(paths, 'link')).toEqual([{ path: 'cta.link' }])
  })
})

describe('the groups the same descent finds', () => {
  it('names every inline object, and no component root', async () => {
    const { groups } = await descendSchema(
      {
        type: 'object',
        properties: {
          address: { type: 'object', properties: { city: { type: 'string' } } },
          cta: { $ref: 'cta' },
          rows: {
            type: 'array',
            items: { type: 'object', properties: { label: { type: 'string' } } },
          },
          sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } },
        },
      },
      resolve,
    )
    // The root and `cta` carry `_component`; the two inline objects do not.
    expect(groups).toEqual([{ path: 'address' }, { path: 'rows.*' }])
  })

  it('counts a pointer’s target as a group, because only a component root is named', async () => {
    const { groups } = await descendSchema(
      {
        type: 'object',
        properties: { box: { $ref: '#/$defs/box' } },
        $defs: { box: { type: 'object', properties: { x: { type: 'string' } } } },
      },
      resolve,
    )
    expect(groups).toEqual([{ path: 'box' }])
  })

  it('names a group whether or not it closes itself', async () => {
    const { groups } = await descendSchema(
      {
        type: 'object',
        properties: {
          open: { type: 'object', properties: { a: { type: 'string' } } },
          shut: {
            type: 'object',
            properties: { b: { type: 'string' } },
            additionalProperties: false,
          },
        },
      },
      resolve,
    )
    expect(groups).toEqual([{ path: 'open' }, { path: 'shut' }])
  })
})

describe('a block list keeps its branches apart', () => {
  /** Two components with the same three property names and different rules. */
  const QUOTE: Record<string, unknown> = {
    type: 'object',
    properties: {
      body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
      more: { type: 'object', 'x-quillet': { widget: 'link' } },
      rel: { type: 'object', 'x-quillet': { ref: 'cta' } },
      meta: { type: 'object', properties: { note: { type: 'string' } } },
    },
  }
  const SNIPPET: Record<string, unknown> = {
    type: 'object',
    properties: {
      body: { type: 'string', 'x-quillet': { widget: 'code', language: 'html' } },
      more: { type: 'string' },
      rel: { type: 'object', 'x-quillet': { ref: 'hero' } },
      meta: { $ref: 'cta' },
    },
  }
  const both = async (name: string) =>
    name === 'quote' ? QUOTE : name === 'snippet' ? SNIPPET : name === 'cta' ? CTA : null

  const list = {
    type: 'object',
    properties: {
      blocks: { type: 'array', items: { oneOf: [{ $ref: 'quote' }, { $ref: 'snippet' }] } },
    },
  }

  it('names the component each path belongs to', async () => {
    const { paths, groups } = await descendSchema(list, both)
    expect(paths).toEqual(
      expect.arrayContaining([
        {
          path: 'blocks.*.body',
          widget: 'richtext',
          translatable: true,
          branches: [{ at: 'blocks.*', name: 'quote' }],
        },
        {
          path: 'blocks.*.body',
          widget: 'code',
          translatable: true,
          branches: [{ at: 'blocks.*', name: 'snippet' }],
        },
        {
          path: 'blocks.*.rel',
          ref: 'cta',
          translatable: true,
          branches: [{ at: 'blocks.*', name: 'quote' }],
        },
        {
          path: 'blocks.*.rel',
          ref: 'hero',
          translatable: true,
          branches: [{ at: 'blocks.*', name: 'snippet' }],
        },
      ]),
    )
    // `quote.meta` is a group and `snippet.meta` is an embedded component, so
    // only one of the two is in the group list — and only for its own branch.
    expect(groups).toEqual([
      { path: 'blocks.*.meta', branches: [{ at: 'blocks.*', name: 'quote' }] },
    ])
  })

  it('projects a widget with the branch it came from', async () => {
    const paths = await propertyPathsOf(list, both)
    expect(pathsWithWidget(paths, 'richtext')).toEqual([
      { path: 'blocks.*.body', branches: [{ at: 'blocks.*', name: 'quote' }] },
      // `snippet.meta` is `cta`, whose own `prose` is richtext — under
      // `snippet`'s branch, not `quote`'s.
      { path: 'blocks.*.meta.prose', branches: [{ at: 'blocks.*', name: 'snippet' }] },
    ])
    expect(pathsWithWidget(paths, 'link')).toEqual([
      { path: 'blocks.*.more', branches: [{ at: 'blocks.*', name: 'quote' }] },
      { path: 'blocks.*.meta.link', branches: [{ at: 'blocks.*', name: 'snippet' }] },
    ])
  })

  it('leaves a list of one component unqualified: there is nothing to tell apart', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: { blocks: { type: 'array', items: { oneOf: [{ $ref: 'quote' }] } } },
      },
      both,
    )
    expect(pathsWithWidget(paths, 'richtext')).toEqual([{ path: 'blocks.*.body' }])
    expect(pathsWithWidget(paths, 'link')).toEqual([{ path: 'blocks.*.more' }])
  })

  it('does not descend a `oneOf` whose branches are not all components', async () => {
    // No single pattern is true of it, which is the same reason
    // `patternProperties` is left alone — and there is no `_component` to tell
    // the branches apart by.
    const { paths } = await descendSchema(
      {
        type: 'object',
        properties: {
          either: {
            oneOf: [
              { type: 'object', properties: { a: { type: 'string' } } },
              { type: 'object', properties: { b: { type: 'string' } } },
            ],
          },
        },
      },
      both,
    )
    expect(paths).toEqual([{ path: 'either', translatable: true }])
  })

  it('matches a qualified pattern only against the block that names it', () => {
    const pattern = { path: 'blocks.*.body', branches: [{ at: 'blocks.*', name: 'quote' }] }
    const body = {
      blocks: [
        { _component: 'quote', body: 'a' },
        { _component: 'snippet', body: 'b' },
        { body: 'c' },
      ],
    }
    expect(matchesIn(pattern, ['blocks', '0', 'body'], body, 'skip')).toBe(true)
    expect(matchesIn(pattern, ['blocks', '1', 'body'], body, 'skip')).toBe(false)
    // A block that names nothing: refuse nothing, but sanitise anyway.
    expect(matchesIn(pattern, ['blocks', '2', 'body'], body, 'skip')).toBe(false)
    expect(matchesIn(pattern, ['blocks', '2', 'body'], body, 'apply')).toBe(true)
  })
})

describe('wholePathsOf', () => {
  it('names every plural outside an array, and none inside one, which merges whole', async () => {
    const plural = { type: 'object', 'x-quillet': { widget: 'plural' } }
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          items: plural,
          cart: { type: 'object', properties: { seats: plural } },
          rows: { type: 'array', items: { type: 'object', properties: { count: plural } } },
        },
      },
      resolve,
    )
    expect([...wholePathsOf(paths)]).toEqual(['items', 'cart.seats'])
  })

  it('names no root, which is a component rather than a field', async () => {
    const paths = await propertyPathsOf(
      { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      resolve,
    )
    expect([...wholePathsOf(paths)]).toEqual([])
  })
})

describe('sharedPathsOf', () => {
  it('drops wildcard paths from the shared set, because an array merges whole', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          sizes: {
            type: 'array',
            items: { type: 'string', 'x-quillet': { translatable: false } },
          },
        },
      },
      resolve,
    )
    expect(sharedPathsOf(paths)).toEqual(['sku'])
  })

  it('reports a path under a shared group, which inherits the flag', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          specs: {
            type: 'object',
            'x-quillet': { translatable: false },
            properties: { weight: { type: 'string' }, depth: { type: 'string' } },
          },
        },
      },
      resolve,
    )
    expect(sharedPathsOf(paths)).toEqual(['specs.weight', 'specs.depth'])
  })
})

describe('a node that stops the walk and keeps going for ajv', () => {
  /**
   * A widget, an `x-quillet.ref` and a bare `$ref` each say "the property *is*
   * the value" — but none of them stops ajv, which applies a sibling
   * `properties`, `prefixItems`, `items` or `oneOf` at the same node anyway.
   * A walk that stopped there reported one leaf and left every field below it
   * outside the sanitiser, the shared-field rule, the link and reference
   * checks and the group check. So the descent goes through the siblings too:
   * wherever ajv would apply a keyword, the walk has to have been there first.
   */
  it('walks the fields under an object widget, and keeps the widget itself', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          clip: {
            type: 'object',
            'x-quillet': { widget: 'video' },
            properties: { caption: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
          },
        },
      }),
    ).toEqual([
      { path: 'clip', widget: 'video', translatable: true },
      { path: 'clip.caption', widget: 'richtext', translatable: true },
    ])
  })

  it('walks the fields under a typed reference', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          rel: {
            type: 'object',
            'x-quillet': { ref: 'target' },
            properties: {
              $ref: { type: 'string' },
              caption: { type: 'string', 'x-quillet': { widget: 'richtext' } },
            },
          },
        },
      }),
    ).toEqual([
      { path: 'rel', ref: 'target', translatable: true },
      { path: 'rel.$ref', translatable: true },
      { path: 'rel.caption', widget: 'richtext', translatable: true },
    ])
  })

  it('walks the fields beside a bare `$ref`, as well as the component it names', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          emb: {
            type: 'object',
            $ref: 'cta',
            properties: { caption: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
          },
        },
      }),
    ).toEqual([
      { path: 'emb.caption', widget: 'richtext', translatable: true },
      { path: 'emb.label', translatable: true },
      { path: 'emb.link', widget: 'link', translatable: true },
      { path: 'emb.prose', widget: 'richtext', translatable: true },
    ])
  })

  it('walks an array beside a widget, by index and by wildcard', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          slots: {
            type: 'object',
            'x-quillet': { widget: 'image' },
            prefixItems: [{ type: 'string', 'x-quillet': { widget: 'richtext' } }],
            items: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          },
        },
      }),
    ).toEqual([
      { path: 'slots', widget: 'image', translatable: true },
      { path: 'slots.*', widget: 'richtext', translatable: true },
      { path: 'slots.0', widget: 'richtext', translatable: true },
    ])
  })

  it('keeps the shared flag reaching a field below a stop keyword', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          clip: {
            type: 'object',
            'x-quillet': { widget: 'video' },
            properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
          },
        },
      },
      resolve,
    )
    expect(sharedPathsOf(paths)).toEqual(['clip.sku'])
  })

  it('reports the object below a stop keyword as a group, so `_component` is refused there', async () => {
    const { groups } = await descendSchema(
      {
        type: 'object',
        properties: {
          clip: {
            type: 'object',
            'x-quillet': { widget: 'video' },
            properties: { caption: { type: 'string' } },
          },
        },
      },
      resolve,
    )
    expect(groups).toEqual([{ path: 'clip' }])
  })

  it('does not report a bare `$ref`’s own node as a group: the component root is there', async () => {
    const { groups } = await descendSchema(
      {
        type: 'object',
        properties: {
          emb: { type: 'object', $ref: 'cta', properties: { caption: { type: 'string' } } },
        },
      },
      resolve,
    )
    expect(groups).toEqual([])
  })
})
