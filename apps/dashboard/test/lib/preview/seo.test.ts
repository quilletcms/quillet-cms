import { describe, expect, it } from 'vitest'
import { readSeo, SEO_DESCRIPTION_LIMIT, SEO_TITLE_LIMIT } from '@/lib/preview/seo'

describe('readSeo', () => {
  it('is null for a component with no seo group', () => {
    expect(readSeo([], {})).toBeNull()
  })

  it('reads the group the schema marked, whatever it is called', () => {
    // The role is the marker, not the property name: a project that calls it
    // `meta` gets the cards too.
    const fields = [
      {
        kind: 'group',
        name: 'meta',
        label: 'Meta',
        required: false,
        translatable: true,
        role: 'seo',
        fields: [
          { kind: 'string', name: 'title', label: 'Title', required: false, translatable: true },
        ],
      },
    ] as never
    expect(readSeo(fields, { meta: { title: 'About us' } })?.title).toBe('About us')
  })

  it('is null where a conventional field is absent', () => {
    const fields = [
      {
        kind: 'group',
        name: 'seo',
        label: 'SEO',
        required: false,
        translatable: true,
        role: 'seo',
        fields: [],
      },
    ] as never
    expect(readSeo(fields, { seo: {} })).toEqual({
      title: null,
      description: null,
      ogImage: null,
      canonical: null,
      noIndex: false,
    })
  })

  it('reads ogImage’s asset id, and drops an empty or malformed string', () => {
    const fields = [
      {
        kind: 'group',
        name: 'seo',
        label: 'SEO',
        required: false,
        translatable: true,
        role: 'seo',
        fields: [],
      },
    ] as never
    expect(readSeo(fields, { seo: { ogImage: { $asset: 'a1' } } })?.ogImage).toBe('a1')
    expect(readSeo(fields, { seo: { ogImage: {} } })?.ogImage).toBeNull()
    expect(readSeo(fields, { seo: { title: '' } })?.title).toBeNull()
  })

  it('states the two limits', () => {
    expect(SEO_TITLE_LIMIT).toBe(60)
    expect(SEO_DESCRIPTION_LIMIT).toBe(155)
  })
})
