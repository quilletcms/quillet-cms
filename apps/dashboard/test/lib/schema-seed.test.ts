import { describe, expect, it } from 'vitest'
import { seedFor } from '@/lib/schema-seed'

describe('seedFor', () => {
  it('gives every required property the emptiest value of its type', () => {
    expect(
      seedFor({
        type: 'object',
        properties: {
          title: { type: 'string' },
          tone: { type: 'string', enum: ['calm', 'loud'] },
          count: { type: 'integer', minimum: 3 },
          ratio: { type: 'number' },
          live: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'string' } },
          nothing: { type: 'null' },
          optional: { type: 'string' },
        },
        required: ['title', 'tone', 'count', 'ratio', 'live', 'tags', 'nothing'],
      }),
    ).toEqual({
      title: '',
      tone: 'calm',
      count: 3,
      ratio: 0,
      live: false,
      tags: [],
      nothing: null,
    })
  })

  it('fills a required object with its own required properties, and no more', () => {
    expect(
      seedFor({
        type: 'object',
        properties: {
          meta: {
            type: 'object',
            properties: { author: { type: 'string' }, draft: { type: 'boolean' } },
            required: ['author'],
          },
        },
        required: ['meta'],
      }),
    ).toEqual({ meta: { author: '' } })
  })

  // A reference is a choice the editor offers as a picker; a seeded `{}` in a
  // slot would be a value the API refuses for a different reason.
  it('leaves a reference slot out, required or not', () => {
    expect(
      seedFor({
        type: 'object',
        properties: {
          title: { type: 'string' },
          hero: { type: 'object', 'x-quillet': { ref: 'hero', label: 'Hero' } },
        },
        required: ['title', 'hero'],
      }),
    ).toEqual({ title: '' })
  })

  it('follows a bare $ref into the closure it was fetched with', () => {
    const cta = {
      type: 'object',
      properties: { label: { type: 'string' } },
      required: ['label'],
    }
    expect(
      seedFor({ type: 'object', properties: { cta: { $ref: 'cta' } }, required: ['cta'] }, { cta }),
    ).toEqual({ cta: { label: '' } })
  })

  // A schema that requires itself can never be satisfied at any depth, so the
  // walk stops where it would start again rather than unrolling it once.
  it('stops at a schema that names itself', () => {
    const node = {
      type: 'object',
      properties: { next: { $ref: 'node' }, name: { type: 'string' } },
      required: ['next', 'name'],
    }
    expect(seedFor(node, { node })).toEqual({ name: '' })
  })

  it('leaves out what it cannot give a value to', () => {
    expect(
      seedFor({
        type: 'object',
        properties: { anything: {}, missing: { $ref: 'never-fetched' } },
        required: ['anything', 'missing', 'undeclared'],
      }),
    ).toEqual({})
  })

  it('is an empty object for anything that is not an object schema', () => {
    expect(seedFor({ type: 'string' })).toEqual({})
    expect(seedFor(undefined)).toEqual({})
    expect(seedFor(null)).toEqual({})
  })

  it('takes a default before the emptiest value, and seeds an optional field that has one', () => {
    expect(
      seedFor({
        type: 'object',
        properties: {
          size: { type: 'string', enum: ['s', 'm'], default: 'm' },
          count: { type: 'integer', default: 3 },
          tone: { type: 'string' },
        },
        required: ['size', 'tone'],
      }),
    ).toEqual({ size: 'm', tone: '', count: 3 })
  })

  it('copies a default rather than sharing it with the schema', () => {
    // The schema is a document body out of the query cache; a seeded array the
    // editor then pushed into would be pushing into the component.
    const schema = {
      type: 'object',
      properties: { tags: { type: 'array', items: { type: 'string' }, default: ['a'] } },
      required: ['tags'],
    }
    const seeded = seedFor(schema) as { tags: string[] }
    seeded.tags.push('b')
    expect(schema.properties.tags.default).toEqual(['a'])
  })

  it('seeds a required embedded component from the component it names', () => {
    expect(
      seedFor(
        { type: 'object', properties: { cta: { $ref: 'cta' } }, required: ['cta'] },
        { cta: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } },
      ),
    ).toEqual({ cta: { label: '' } })
  })

  it('seeds a required block list as an empty array', () => {
    expect(
      seedFor({
        type: 'object',
        properties: { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } },
        required: ['sections'],
      }),
    ).toEqual({ sections: [] })
  })

  describe('the two widgets', () => {
    const template = (placeholders?: string[]) => ({
      type: 'string',
      'x-quillet': { widget: 'template', ...(placeholders ? { placeholders } : {}) },
    })
    const plural = (placeholders?: string[]) => ({
      type: 'object',
      'x-quillet': { widget: 'plural', ...(placeholders ? { placeholders } : {}) },
    })
    const requiring = (properties: Record<string, unknown>) => ({
      type: 'object',
      properties,
      required: Object.keys(properties),
    })

    it('seeds a required template with its placeholders, each written once and spaced', () => {
      expect(
        seedFor(requiring({ greeting: template(['name', 'user.city']) }), {}, 'en-US'),
      ).toEqual({ greeting: '{{ name }} {{ user.city }}' })
    })

    it('keeps the empty seed for a template with no placeholders', () => {
      expect(seedFor(requiring({ a: template([]), b: template() }), {}, 'en-US')).toEqual({
        a: '',
        b: '',
      })
    })

    it('seeds a required plural with the default locale’s forms, each holding its placeholders', () => {
      const schema = requiring({ items: plural(['count']) })
      expect(seedFor(schema, {}, 'en-US')).toEqual({
        items: { one: '{{ count }}', other: '{{ count }}' },
      })
      expect(seedFor(schema, {}, 'uk-UA')).toEqual({
        items: {
          one: '{{ count }}',
          few: '{{ count }}',
          many: '{{ count }}',
          other: '{{ count }}',
        },
      })
    })

    it('leaves out a required plural with no placeholders, as a reference slot is', () => {
      expect(seedFor(requiring({ a: plural([]), b: plural() }), {}, 'en-US')).toEqual({})
    })

    it('leaves out a required plural when it is not told the locale', () => {
      expect(seedFor(requiring({ items: plural(['count']) }))).toEqual({})
    })

    it('seeds neither widget where it is optional', () => {
      expect(
        seedFor(
          {
            type: 'object',
            properties: { greeting: template(['name']), items: plural(['count']) },
          },
          {},
          'en-US',
        ),
      ).toEqual({})
    })
  })
})
