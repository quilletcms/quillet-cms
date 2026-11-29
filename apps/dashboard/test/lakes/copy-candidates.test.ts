import { describe, expect, it } from 'vitest'
import { foldersOf, underFolder } from '@/components/lakes/copy-candidates'
import type { Candidate } from '@/components/schema-form/ref-candidates'

describe('the folders Add copies offers', () => {
  it('lists every folder that holds a copy, at any depth, with how many', () => {
    const c = (key: string) => ({ key, title: '' }) as Candidate
    expect(
      foldersOf(
        [
          'common/done',
          'general/buttons/add',
          'general/buttons/dialog/close',
          '_singletons/site',
          'hero',
        ].map(c),
      ),
    ).toEqual([
      { prefix: '_singletons/', count: 1 },
      { prefix: 'common/', count: 1 },
      { prefix: 'general/', count: 2 },
      { prefix: 'general/buttons/', count: 2 },
      { prefix: 'general/buttons/dialog/', count: 1 },
    ])
    expect(
      underFolder(
        ['general/buttons/b', 'general/x', 'general/buttons/a/z'].map(c),
        'general/buttons/',
      ).map((x) => x.key),
    ).toEqual(['general/buttons/a/z', 'general/buttons/b'])
  })
})
