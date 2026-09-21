import { SNIPPET_WIDTH, snippet, terms } from '../src/search/snippet'

describe('terms', () => {
  it('lower-cases, splits on anything that is not a letter or digit and drops one-character tokens', () => {
    expect(terms('Promoting AN environment, v2')).toEqual(['promoting', 'an', 'environment', 'v2'])
  })

  it('keeps the words of a quoted phrase and drops a negated term', () => {
    // Mongo's own grammar: a phrase's words *are* matched and must be
    // highlighted; a negated term is matched against and must not be.
    expect(terms('"revalidate webhook" -draft')).toEqual(['revalidate', 'webhook'])
  })

  it('keeps at most ten', () => {
    const many = Array.from({ length: 20 }, (_, i) => `term${i}`).join(' ')
    expect(terms(many)).toHaveLength(10)
  })

  it('answers nothing for a query with no words in it', () => {
    expect(terms('  -  ')).toEqual([])
  })
})

describe('snippet', () => {
  const lorem = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')

  it('centres the window a third of the way in, with ellipses on both sides', () => {
    const out = snippet(lorem, ['word100'])
    expect(out.startsWith('…')).toBe(true)
    expect(out.endsWith('…')).toBe(true)
    expect(out).toContain('word100')
    expect(out.length).toBeLessThanOrEqual(SNIPPET_WIDTH + 2)
  })

  it('opens at the beginning, with no leading ellipsis, for a term near the start', () => {
    const out = snippet(lorem, ['word0'])
    expect(out.startsWith('…')).toBe(false)
    expect(out.startsWith('word0')).toBe(true)
  })

  it('shows the opening of the section when nothing matches', () => {
    // A hit that matched on `title` alone, or on a stem whose surface form
    // differs, has nothing to centre on — and the opening is the most useful
    // thing to show.
    const out = snippet(lorem, ['nothinghere'])
    expect(out.startsWith('word0')).toBe(true)
  })

  it('is case-insensitive about where to centre', () => {
    expect(snippet('Alpha Beta Gamma', ['beta'])).toBe('Alpha Beta Gamma')
  })

  it('leaves a short text whole, with no ellipses at all', () => {
    expect(snippet('A short section.', ['short'])).toBe('A short section.')
  })

  it('answers an empty string for an empty text', () => {
    expect(snippet('', ['anything'])).toBe('')
  })
})
