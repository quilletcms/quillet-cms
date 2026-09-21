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

  it('never opens or closes on half of a surrogate pair', () => {
    /** Whether any code point of `out` is an orphaned half of a pair. */
    const torn = (out: string) =>
      [...out].some(
        (ch) => ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff,
      )

    // An emoji is two UTF-16 units, and either edge of the window can land
    // between them — which would answer half a character, and render as a box.
    const atTheEnd = `${'a'.repeat(179)}🙂${'b'.repeat(50)}`
    const closed = snippet(atTheEnd, ['nothinghere'])
    expect(torn(closed)).toBe(false)
    expect(closed).toBe(`${'a'.repeat(179)}…`)

    const atTheStart = `${'x'.repeat(59)}🙂${'y'.repeat(59)}needle${'z'.repeat(200)}`
    const opened = snippet(atTheStart, ['needle'])
    expect(torn(opened)).toBe(false)
    expect(opened.startsWith('…🙂')).toBe(true)
    expect(opened).toContain('needle')
  })
})
