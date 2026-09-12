import {
  descendSchema,
  pathsWithWidget,
  propertyPathsOf,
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
    expect(pathsWithWidget(paths, 'richtext').sort()).toEqual(['a', 'cta.prose'])
    expect(pathsWithWidget(paths, 'link')).toEqual(['cta.link'])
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
    expect([...groups].sort()).toEqual(['address', 'rows.*'])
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
    expect(groups).toEqual(['box'])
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
    expect([...groups].sort()).toEqual(['open', 'shut'])
  })
})
