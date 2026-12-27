import { describe, expect, it } from 'vitest'
import { placeholderBody } from '@/lib/preview/placeholder'
import type { FieldSpec } from '@/lib/schema-form/field-spec'

function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

describe('placeholderBody', () => {
  it('takes the schema default before inventing anything', () => {
    expect(
      placeholderBody([field({ kind: 'string', name: 'headline', default: 'Ship it' })]),
    ).toEqual({ headline: 'Ship it' })
  })

  it('takes an enum first entry before inventing anything', () => {
    expect(
      placeholderBody([field({ kind: 'string', name: 'size', enum: ['small', 'large'] })]),
    ).toEqual({
      size: 'small',
    })
  })

  it('writes a heading from the label and a body from filler', () => {
    const body = placeholderBody([
      field({ kind: 'string', name: 'headline', label: 'product headline' }),
      field({ kind: 'string', name: 'blurb', widget: 'textarea', label: 'Blurb' }),
    ])
    expect(body.headline).toBe('Product Headline')
    expect(typeof body.blurb).toBe('string')
    expect((body.blurb as string).length).toBeGreaterThan(40)
  })

  it('writes a template with its placeholders in it, and a plural’s other form', () => {
    const body = placeholderBody([
      field({ kind: 'template', name: 'greeting', label: 'greeting', placeholders: ['name'] }),
      field({ kind: 'template', name: 'seeded', placeholders: [], default: 'Welcome' }),
      field({ kind: 'plural', name: 'items', label: 'items left', placeholders: ['count'] }),
    ])
    expect(body).toEqual({
      greeting: 'Greeting {{ name }}',
      seeded: 'Welcome',
      items: { other: 'Items Left {{ count }}' },
    })
  })

  it('writes each format as something of that format', () => {
    const body = placeholderBody([
      field({ kind: 'string', name: 'when', format: 'date' }),
      field({ kind: 'string', name: 'who', format: 'email' }),
      field({ kind: 'string', name: 'where', format: 'uri' }),
    ])
    expect(body.when).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(body.who).toBe('name@example.com')
    expect(body.where).toBe('https://example.com')
  })

  it('writes a link as a label and an href', () => {
    expect(
      placeholderBody([field({ kind: 'link', name: 'cta', label: 'Call to action' })]),
    ).toEqual({
      cta: { label: 'Call to action', href: 'https://example.com' },
    })
  })

  it('leaves an asset out, because the renderer draws its own box', () => {
    // Design §5.5: there is no such thing as a plausible fake asset id, so
    // placeholder mode draws a generated box rather than pointing at nothing.
    expect(placeholderBody([field({ kind: 'asset', name: 'art', media: 'image' })])).toEqual({})
  })

  it('goes into a group and an embedded component', () => {
    expect(
      placeholderBody([
        field({
          kind: 'group',
          name: 'seo',
          fields: [field({ kind: 'string', name: 'title' })] as never,
        }),
      ]),
    ).toEqual({ seo: { title: 'Title' } })
  })

  it('writes one block of each kind the list allows', () => {
    // So an author sees what their list can hold, not only its first entry.
    const body = placeholderBody([
      field({
        kind: 'blocks',
        name: 'blocks',
        blocks: [
          {
            component: 'hero',
            label: 'Hero',
            fields: [field({ kind: 'string', name: 'headline' })],
          },
          { component: 'cta', label: 'CTA', fields: [field({ kind: 'string', name: 'label' })] },
        ],
      }),
    ])
    expect(body.blocks).toEqual([
      { _component: 'hero', headline: 'Headline' },
      { _component: 'cta', label: 'Label' },
    ])
  })

  it('honours a maxItems of one', () => {
    const body = placeholderBody([
      field({
        kind: 'blocks',
        name: 'blocks',
        maxItems: 1,
        blocks: [
          { component: 'hero', label: 'Hero', fields: [] },
          { component: 'cta', label: 'CTA', fields: [] },
        ],
      }),
    ])
    expect(body.blocks).toEqual([{ _component: 'hero' }])
  })

  it('writes nothing for a hidden field', () => {
    expect(placeholderBody([field({ kind: 'string', name: 'internal', role: 'hidden' })])).toEqual(
      {},
    )
  })
})
