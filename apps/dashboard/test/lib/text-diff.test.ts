import { describe, expect, it } from 'vitest'
import { DIFF_LINE_LIMIT, diffLines } from '@/lib/text-diff'

describe('diffLines', () => {
  it('reports identical text as all the same', () => {
    expect(diffLines('a\nb', 'a\nb')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'same', text: 'b' },
    ])
  })

  it('marks an inserted and a removed line, keeping the common ones', () => {
    expect(diffLines('a\nb\nc', 'a\nx\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'added', text: 'x' },
      { kind: 'same', text: 'c' },
    ])
  })

  it('handles an empty side', () => {
    expect(diffLines('', 'a')).toEqual([{ kind: 'added', text: 'a' }])
    expect(diffLines('a', '')).toEqual([{ kind: 'removed', text: 'a' }])
    expect(diffLines('', '')).toEqual([])
  })

  it('prefers the longest common subsequence, so a moved block is one removal and one addition', () => {
    expect(diffLines('a\nb\nc\nd', 'b\nc\nd\na')).toEqual([
      { kind: 'removed', text: 'a' },
      { kind: 'same', text: 'b' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: 'd' },
      { kind: 'added', text: 'a' },
    ])
  })

  it('gives up on a text over the limit and shows both sides whole', () => {
    const big = Array.from({ length: DIFF_LINE_LIMIT + 1 }, (_, i) => `l${i}`).join('\n')
    const out = diffLines(big, 'x')

    expect(out.filter((line) => line.kind === 'removed')).toHaveLength(DIFF_LINE_LIMIT + 1)
    expect(out.filter((line) => line.kind === 'added')).toEqual([{ kind: 'added', text: 'x' }])
    expect(out.filter((line) => line.kind === 'same')).toEqual([])
  })
})
