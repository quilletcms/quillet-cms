import { describe, expect, it } from 'vitest'
import { analyseSchema, REASONS } from '@/lib/schema-form/simple-schema'
import type { BlocksSpec, ComponentSpec, FieldSpec } from '@/lib/schema-form/field-spec'

/** A root that holds exactly the one property under test. */
const root = (name: string, property: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'object',
  properties: { [name]: property },
  additionalProperties: false,
  'x-quillet': { order: [name] },
  ...extra,
})

function fieldsOf(schema: unknown, refs: Record<string, unknown> = {}): FieldSpec[] {
  const analysis = analyseSchema(schema, refs)
  if (analysis.simple !== true) throw new Error(`not simple: ${JSON.stringify(analysis)}`)
  return analysis.fields
}

describe('the v2 form rule', () => {
  it('reads rich text as its own kind', () => {
    const [field] = fieldsOf(
      root('body', { type: 'string', maxLength: 8000, 'x-quillet': { widget: 'richtext' } }),
    )
    expect(field).toMatchObject({ kind: 'richtext', name: 'body', maxLength: 8000 })
  })

  it('reads code with its language', () => {
    const [field] = fieldsOf(
      root('snippet', { type: 'string', 'x-quillet': { widget: 'code', language: 'typescript' } }),
    )
    expect(field).toMatchObject({ kind: 'code', language: 'typescript' })
  })

  it('refuses code with no language', () => {
    const analysis = analyseSchema(
      root('snippet', { type: 'string', 'x-quillet': { widget: 'code' } }),
    )
    expect(analysis).toEqual({ simple: false, reason: REASONS.codeNeedsLanguage })
  })

  it('reads the three media widgets as one kind with its bounds', () => {
    const [field] = fieldsOf(
      root('poster', {
        type: 'object',
        'x-quillet': { widget: 'video', accept: ['video/mp4'], maxBytes: 10_485_760 },
      }),
    )
    expect(field).toMatchObject({
      kind: 'asset',
      media: 'video',
      accept: ['video/mp4'],
      maxBytes: 10_485_760,
    })
  })

  it('reads a link', () => {
    const [field] = fieldsOf(root('cta', { type: 'object', 'x-quillet': { widget: 'link' } }))
    expect(field).toMatchObject({ kind: 'link', name: 'cta' })
  })

  it('accepts the four formats and refuses a fifth', () => {
    for (const format of ['date', 'date-time', 'uri', 'email'] as const) {
      const [field] = fieldsOf(root('when', { type: 'string', format }))
      expect(field).toMatchObject({ kind: 'string', format })
    }
    expect(analyseSchema(root('id', { type: 'string', format: 'uuid' }))).toEqual({
      simple: false,
      reason: REASONS.badFormat,
    })
  })

  it('carries defaults, bounds and the translatable flag', () => {
    const [field] = fieldsOf(
      root('headline', {
        type: 'string',
        maxLength: 120,
        default: 'Hello',
        'x-quillet': { label: 'Headline', help: 'One line.', translatable: false },
      }),
    )
    expect(field).toMatchObject({
      kind: 'string',
      label: 'Headline',
      help: 'One line.',
      translatable: false,
      default: 'Hello',
      maxLength: 120,
    })
  })

  it('defaults translatable to true', () => {
    const [field] = fieldsOf(root('headline', { type: 'string' }))
    expect(field.translatable).toBe(true)
  })

  it('sorts by x-quillet.order rather than by key position', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { blurb: { type: 'string' }, headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline', 'blurb'] },
    })
    expect(fields.map((field) => field.name)).toEqual(['headline', 'blurb'])
  })

  it('falls back to insertion order where there is no order', () => {
    const fields = fieldsOf({
      type: 'object',
      properties: { blurb: { type: 'string' }, headline: { type: 'string' } },
    })
    expect(fields.map((field) => field.name)).toEqual(['blurb', 'headline'])
  })

  it('draws a field an order forgot to name rather than losing it', () => {
    // A partial `order` is not an error here: meta-validation refuses one, and
    // this is the reader. The listed names come first, the rest follow in key
    // position, and all nine of nine fields are drawn.
    const fields = fieldsOf({
      type: 'object',
      properties: { blurb: { type: 'string' }, headline: { type: 'string' } },
      'x-quillet': { order: ['headline'] },
    })
    expect(fields.map((field) => field.name)).toEqual(['headline', 'blurb'])
  })

  it('reads a group of leaves as its own kind', () => {
    const [field] = fieldsOf(
      root('address', {
        type: 'object',
        properties: { street: { type: 'string' }, city: { type: 'string' } },
        required: ['street'],
        additionalProperties: false,
        'x-quillet': { order: ['city', 'street'] },
      }),
    )
    expect(field.kind).toBe('group')
    expect((field as { fields: FieldSpec[] }).fields.map((sub) => sub.name)).toEqual([
      'city',
      'street',
    ])
  })

  it('reads an embedded component with the target name and its own fields', () => {
    const fields = fieldsOf(root('cta', { $ref: 'cta' }), {
      cta: root('label', { type: 'string' }),
    })
    const field = fields[0] as ComponentSpec
    expect(field.kind).toBe('component')
    expect(field.component).toBe('cta')
    expect(field.fields.map((sub) => sub.name)).toEqual(['label'])
  })

  it('reads a block list with every allowed component', () => {
    const fields = fieldsOf(
      root('sections', {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      }),
      {
        hero: { ...root('headline', { type: 'string' }), title: 'Hero' },
        cta: { ...root('label', { type: 'string' }), title: 'CTA' },
      },
    )
    const field = fields[0] as BlocksSpec
    expect(field.kind).toBe('blocks')
    expect(field.maxItems).toBe(20)
    expect(field.blocks.map((block) => [block.component, block.label])).toEqual([
      ['hero', 'Hero'],
      ['cta', 'CTA'],
    ])
  })

  it('refuses an inline object inside a block list', () => {
    const analysis = analyseSchema(
      root('sections', {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { type: 'object', properties: {} }] },
      }),
      { hero: root('headline', { type: 'string' }) },
    )
    expect(analysis).toEqual({ simple: false, reason: REASONS.blockListItems })
  })

  it('refuses components nested more than five levels deep', () => {
    const chain = (next: string) => root('down', { $ref: next })
    const refs = {
      a: chain('b'),
      b: chain('c'),
      c: chain('d'),
      d: chain('e'),
      e: chain('f'),
      f: root('leaf', { type: 'string' }),
    }
    expect(analyseSchema(root('down', { $ref: 'a' }), refs)).toEqual({
      simple: false,
      reason: REASONS.tooDeep,
    })
  })

  it('takes a chain exactly five components deep', () => {
    // The bound is the limit rather than one short of it: five edges is what
    // §4.3 allows, and a rule that refused the fifth would refuse a schema the
    // API accepts — two verdicts about one component, the wrong one first.
    const chain = (next: string) => root('down', { $ref: next })
    const refs = {
      a: chain('b'),
      b: chain('c'),
      c: chain('d'),
      d: chain('e'),
      e: root('leaf', { type: 'string' }),
    }
    expect(analyseSchema(root('down', { $ref: 'a' }), refs).simple).toBe(true)
  })

  it('names the component that contains itself', () => {
    const analysis = analyseSchema(root('section', { $ref: 'page' }), {
      page: root('section', { $ref: 'page' }),
    })
    expect(analysis).toEqual({ simple: false, reason: REASONS.cycle('page') })
  })

  it('has no answer while a referenced component is still in flight', () => {
    expect(analyseSchema(root('cta', { $ref: 'cta' }), { cta: undefined })).toEqual({
      simple: null,
    })
  })

  it('accepts an annotation the builder does not write', () => {
    const [field] = fieldsOf(root('headline', { type: 'string', examples: ['Hi'] }))
    expect(field.kind).toBe('string')
  })

  it('refuses an x-quillet key the rule does not list', () => {
    expect(
      analyseSchema(root('headline', { type: 'string', 'x-quillet': { colour: 'red' } })),
    ).toEqual({
      simple: false,
      reason: REASONS.extension('colour'),
    })
  })

  it('refuses preview and singleton anywhere but the root', () => {
    // They are facts about a component, and a property is not one. The root
    // keeps them, which is the half that has to go on working.
    expect(
      analyseSchema(root('headline', { type: 'string', 'x-quillet': { preview: 'a' } })),
    ).toEqual({ simple: false, reason: REASONS.extension('preview') })
    expect(
      analyseSchema(root('headline', { type: 'string' }, { 'x-quillet': { singleton: true } }))
        .simple,
    ).toBe(true)
  })

  it('refuses _component as an author property', () => {
    expect(analyseSchema(root('_component', { type: 'string' }))).toEqual({
      simple: false,
      reason: REASONS.reservedComponent,
    })
  })
})
