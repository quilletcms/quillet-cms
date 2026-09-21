import { mergeHits, type MergeCandidate } from '../src/search/merge'

const hit = (over: Partial<MergeCandidate> & { key: string }): MergeCandidate => ({
  sectionId: '',
  score: 1,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  fallback: false,
  ...over,
})

describe('mergeHits', () => {
  it('drops a fallback hit whose key has any entry in the requested locale', () => {
    const merged = mergeHits(
      [hit({ key: 'a' })],
      [hit({ key: 'b', fallback: true }), hit({ key: 'c', fallback: true })],
      new Set(['c']),
    )
    // `c` exists in the requested locale — whether or not it *matched* — so
    // answering its default-locale text would promise a snippet the reader
    // will not be served.
    expect(merged.map((entry) => entry.key)).toEqual(['a', 'b'])
  })

  it('sorts by score descending', () => {
    const merged = mergeHits(
      [hit({ key: 'low', score: 0.5 }), hit({ key: 'high', score: 9 })],
      [],
      new Set(),
    )
    expect(merged.map((entry) => entry.key)).toEqual(['high', 'low'])
  })

  it('puts the requested locale first under an equal score', () => {
    const merged = mergeHits(
      [hit({ key: 'zeta', score: 2 })],
      [hit({ key: 'alpha', score: 2, fallback: true })],
      new Set(),
    )
    expect(merged.map((entry) => entry.key)).toEqual(['zeta', 'alpha'])
  })

  it('breaks a remaining tie by updatedAt descending, then key, then sectionId', () => {
    const older = new Date('2025-01-01T00:00:00Z')
    const newer = new Date('2026-06-01T00:00:00Z')
    const merged = mergeHits(
      [
        hit({ key: 'b', sectionId: 'two', updatedAt: newer }),
        hit({ key: 'b', sectionId: 'one', updatedAt: newer }),
        hit({ key: 'a', sectionId: '', updatedAt: older }),
      ],
      [],
      new Set(),
    )
    expect(merged.map((entry) => `${entry.key}#${entry.sectionId}`)).toEqual([
      'b#one',
      'b#two',
      'a#',
    ])
  })

  it('answers the requested locale alone when there is no fallback list', () => {
    expect(mergeHits([hit({ key: 'a' })], [], new Set())).toHaveLength(1)
  })
})
