import { describe, expect, it } from 'vitest'
import { pageSeedSchema } from '@/components/builder/page-seed'
import { analyseSchema } from '@/lib/schema-form/simple-schema'
import { BUILDER_TYPES } from '@/lib/schema-builder'

describe('pageSeedSchema', () => {
  it('marks the component as a page', () => {
    expect(pageSeedSchema()['x-quillet']).toMatchObject({ page: true })
  })

  it('seeds the five SEO fields in a group that says it is SEO', () => {
    const seo = (pageSeedSchema().properties as Record<string, unknown>).seo as Record<
      string,
      unknown
    >
    expect((seo['x-quillet'] as Record<string, unknown>).role).toBe('seo')
    expect(Object.keys(seo.properties as Record<string, unknown>)).toEqual([
      'title',
      'description',
      'ogImage',
      'canonical',
      'noIndex',
    ])
  })

  // An empty `items.oneOf` fails `analyseSchema` outright
  // (`simple-schema.ts:367`), so the seed carries no `blocks` property at all
  // — the builder adds one, called "Block list", the moment somebody wants it.
  it('seeds no blocks — the builder offers "Block list" to add one', () => {
    const seed = pageSeedSchema()
    expect((seed.properties as Record<string, unknown>).blocks).toBeUndefined()
    expect((seed['x-quillet'] as Record<string, unknown>).order).toEqual(['seo'])
    expect(BUILDER_TYPES.find((entry) => entry.value === 'blocks')?.label).toBe('Block list')
  })

  it('is a schema a form can be drawn from', () => {
    // The seed is what somebody opens the builder on; one the analysis refuses
    // would drop them straight into the JSON view on a component they did not
    // write.
    expect(analyseSchema(pageSeedSchema()).simple).toBe(true)
  })
})
