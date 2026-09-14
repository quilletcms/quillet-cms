import { describe, expect, it } from 'vitest'
import { rolesIn } from '@/lib/preview/roles'
import type { FieldSpec } from '@/lib/schema-form/field-spec'

/** A field with the parts every kind carries, so a case states only its own. */
function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

/** The roles assigned to a list, by name, which is what every case asserts. */
function roles(fields: FieldSpec[]): [string, string | null][] {
  return rolesIn(fields).map(({ field: f, role }) => [f.name, role])
}

describe('rolesIn', () => {
  it('makes the first plain string the heading and the rest body', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'headline' }),
        field({ kind: 'string', name: 'blurb' }),
      ]),
    ).toEqual([
      ['headline', 'heading'],
      ['blurb', 'body'],
    ])
  })

  it('does not make a long string the heading', () => {
    expect(roles([field({ kind: 'string', name: 'essay', maxLength: 5000 })])).toEqual([
      ['essay', 'body'],
    ])
  })

  it('still makes an exactly-120 string the heading (the boundary)', () => {
    expect(roles([field({ kind: 'string', name: 'headline', maxLength: 120 })])).toEqual([
      ['headline', 'heading'],
    ])
  })

  it('reads markdown and textarea as body, whatever their position', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'intro', widget: 'textarea' }),
        field({ kind: 'string', name: 'headline' }),
      ]),
    ).toEqual([
      ['intro', 'body'],
      // Still the heading: `intro` is not plain, so it never took it.
      ['headline', 'heading'],
    ])
  })

  it('reads a choice, a date and an address as what they are', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'size', enum: ['s', 'm'] }),
        field({ kind: 'string', name: 'published', format: 'date' }),
        field({ kind: 'string', name: 'href', format: 'uri' }),
      ]),
    ).toEqual([
      ['size', 'meta'],
      ['published', 'meta'],
      ['href', 'action'],
    ])
  })

  it('reads the non-string kinds', () => {
    expect(
      roles([
        field({ kind: 'asset', name: 'art', media: 'image' }),
        field({ kind: 'link', name: 'cta' }),
        field({ kind: 'richtext', name: 'prose' }),
        field({ kind: 'code', name: 'snippet', language: 'json' }),
        field({ kind: 'number', name: 'count', integer: true }),
        field({ kind: 'boolean', name: 'featured' }),
      ]),
    ).toEqual([
      ['art', 'media'],
      ['cta', 'action'],
      ['prose', 'body'],
      ['snippet', 'meta'],
      ['count', 'meta'],
      ['featured', 'meta'],
    ])
  })

  it('gives the structural kinds no role of their own', () => {
    expect(
      roles([
        field({ kind: 'group', name: 'seo', fields: [] }),
        field({ kind: 'blocks', name: 'blocks', blocks: [] }),
        field({ kind: 'ref', name: 'author', target: 'person' }),
      ]),
    ).toEqual([
      ['seo', null],
      ['blocks', null],
      ['author', null],
    ])
  })

  it('lets a written role win over every inference', () => {
    expect(
      roles([
        field({ kind: 'string', name: 'eyebrow', role: 'eyebrow' }),
        field({ kind: 'group', name: 'seo', fields: [], role: 'seo' }),
        field({ kind: 'number', name: 'internal', integer: true, role: 'hidden' }),
      ]),
    ).toEqual([
      ['eyebrow', 'eyebrow'],
      ['seo', 'seo'],
      ['internal', 'hidden'],
    ])
  })

  it('still infers a heading where an explicit one sits later', () => {
    // Two headings is legal (design §3.3) and this is the predictable reading:
    // inference does not look ahead at what somebody wrote further down.
    expect(
      roles([
        field({ kind: 'string', name: 'first' }),
        field({ kind: 'string', name: 'second', role: 'heading' }),
      ]),
    ).toEqual([
      ['first', 'heading'],
      ['second', 'heading'],
    ])
  })
})
