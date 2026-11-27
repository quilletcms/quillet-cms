import { describe, expect, it } from 'vitest'
import { onePerKey } from '@/components/schema-form/ref-candidates'

const row = (key: string, locale: string, title: string | null) => ({
  key,
  locale,
  title,
  effectiveSchema: null,
})

/** The title `onePerKey` gives the one key in `rows`, read both ways round. */
function titleBothWays(rows: ReturnType<typeof row>[]): [string, string] {
  const forward = onePerKey(rows, 'en-US')
  const backward = onePerKey([...rows].reverse(), 'en-US')
  expect(forward).toHaveLength(1)
  expect(backward).toHaveLength(1)
  return [forward[0].title, backward[0].title]
}

describe('onePerKey', () => {
  it('titles a key by the default locale when it has a title, whichever row comes first', () => {
    expect(titleBothWays([row('a', 'en-US', 'Hero'), row('a', 'de-DE', 'Held')])).toEqual([
      'Hero',
      'Hero',
    ])
  })

  it('falls back to another locale’s title when the default row has none, in either order', () => {
    expect(titleBothWays([row('a', 'en-US', null), row('a', 'de-DE', 'Held')])).toEqual([
      'Held',
      'Held',
    ])
  })

  it('leaves a key untitled when no row has a title', () => {
    expect(titleBothWays([row('a', 'en-US', null), row('a', 'de-DE', null)])).toEqual(['', ''])
  })

  it('keeps one candidate per key, in the order keys first appear', () => {
    const candidates = onePerKey(
      [
        row('b', 'de-DE', 'Bee'),
        row('a', 'en-US', 'Ay'),
        row('b', 'en-US', null),
        row('a', 'uk-UA', 'Ей'),
        row('c', 'uk-UA', null),
      ],
      'en-US',
    )
    expect(candidates.map(({ key, title }) => [key, title])).toEqual([
      ['b', 'Bee'],
      ['a', 'Ay'],
      ['c', ''],
    ])
  })
})
