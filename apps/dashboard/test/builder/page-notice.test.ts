import { describe, expect, it } from 'vitest'
import { pageComponentNotice } from '@/components/builder/page-notice'
import { pageSeedSchema } from '@/components/builder/page-seed'

const ORDINARY = { type: 'object', properties: { title: { type: 'string' } } }

describe('pageComponentNotice', () => {
  it('says nothing about a component that is not a page', () => {
    expect(pageComponentNotice(ORDINARY)).toBeNull()
  })

  it('says nothing while there is no body to check', () => {
    expect(pageComponentNotice(null)).toBeNull()
  })

  it('says nothing about a page with both an SEO group and a block list', () => {
    expect(pageComponentNotice(pageSeedSchema())).not.toBeNull()
    const withBlocks = {
      ...pageSeedSchema(),
      properties: {
        ...(pageSeedSchema().properties as Record<string, unknown>),
        blocks: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } },
      },
    }
    expect(pageComponentNotice(withBlocks)).toBeNull()
  })

  it('names what is missing on a bare page component', () => {
    const bare = {
      type: 'object',
      properties: { title: { type: 'string' } },
      'x-quillet': { page: true },
    }
    const notice = pageComponentNotice(bare)
    expect(notice).toMatch(/no SEO fields/)
    expect(notice).toMatch(/no blocks/)
  })

  it('names only the missing half when the other is present', () => {
    const withSeo = {
      type: 'object',
      properties: {
        meta: { type: 'object', 'x-quillet': { role: 'seo' }, properties: {} },
      },
      'x-quillet': { page: true },
    }
    expect(pageComponentNotice(withSeo)).toMatch(/no blocks/)
    expect(pageComponentNotice(withSeo)).not.toMatch(/no SEO fields/)
  })
})
