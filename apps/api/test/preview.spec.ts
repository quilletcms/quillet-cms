import { PREVIEW_LIMIT, excerptOf, previewFieldOf, previewOf } from '../src/schemas/preview'

describe('previewFieldOf', () => {
  it('reads the root setting and nothing else', () => {
    expect(previewFieldOf({ type: 'object', 'x-quillet': { preview: 'headline' } })).toBe(
      'headline',
    )
    expect(previewFieldOf({ type: 'object', 'x-quillet': {} })).toBeNull()
    expect(previewFieldOf({ type: 'object' })).toBeNull()
    expect(previewFieldOf(null)).toBeNull()
    // A nested one is refused on save (§8.1) and ignored here.
    expect(
      previewFieldOf({
        type: 'object',
        properties: { a: { type: 'object', 'x-quillet': { preview: 'b' } } },
      }),
    ).toBeNull()
  })

  it('answers null for a setting that is not a name', () => {
    expect(previewFieldOf({ 'x-quillet': { preview: '' } })).toBeNull()
    expect(previewFieldOf({ 'x-quillet': { preview: 42 } })).toBeNull()
    expect(previewFieldOf({ 'x-quillet': { preview: null } })).toBeNull()
    expect(previewFieldOf({ 'x-quillet': ['preview'] })).toBeNull()
    expect(previewFieldOf({ 'x-quillet': null })).toBeNull()
    expect(previewFieldOf([{ 'x-quillet': { preview: 'headline' } }])).toBeNull()
    expect(previewFieldOf('hero')).toBeNull()
  })
})

describe('previewOf', () => {
  it('takes the named field when it is a non-empty string', () => {
    expect(previewOf({ headline: 'Spring sale' }, 'headline')).toBe('Spring sale')
  })

  it('answers null for everything that is not one', () => {
    expect(previewOf({ headline: '' }, 'headline')).toBeNull()
    expect(previewOf({ headline: '   ' }, 'headline')).toBeNull()
    expect(previewOf({ headline: 42 }, 'headline')).toBeNull()
    expect(previewOf({}, 'headline')).toBeNull()
    expect(previewOf(null, 'headline')).toBeNull()
    expect(previewOf({ headline: 'x' }, null)).toBeNull()
    expect(previewOf(['Spring sale'], 'headline')).toBeNull()
    expect(previewOf('Spring sale', 'headline')).toBeNull()
  })

  it('trims and cuts to the limit', () => {
    expect(previewOf({ headline: '  Spring  ' }, 'headline')).toBe('Spring')
    expect(previewOf({ headline: 'x'.repeat(200) }, 'headline')).toBe('x'.repeat(PREVIEW_LIMIT))
    expect(previewOf({ headline: 'x'.repeat(200) }, 'headline')).toHaveLength(120)
    // Trimmed first, then cut: the padding is not part of the label and must
    // not eat into what the label is allowed to say.
    expect(previewOf({ headline: `   ${'x'.repeat(130)}   ` }, 'headline')).toBe(
      'x'.repeat(PREVIEW_LIMIT),
    )
  })

  it('cuts between characters, never through one', () => {
    // An emoji is a surrogate pair, so a cut by UTF-16 code unit at the limit
    // would store the first half of one: not a character, and a replacement
    // box wherever it is drawn.
    const label = `${'x'.repeat(PREVIEW_LIMIT - 1)}\u{1F600}tail`
    const cut = previewOf({ headline: label }, 'headline')
    expect(cut).toBe(`${'x'.repeat(PREVIEW_LIMIT - 1)}\u{1F600}`)
    expect([...(cut ?? '')]).toHaveLength(PREVIEW_LIMIT)
    // No lone surrogate anywhere in it.
    expect(cut).toBe(cut?.normalize())
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut ?? ''),
    ).toBe(false)
  })
})

describe('excerptOf', () => {
  it('cuts an excerpt by code point', () => {
    const text = 'a'.repeat(119) + '😀' + 'tail'
    expect(excerptOf(text)).toBe('a'.repeat(119) + '😀')
    expect(excerptOf('   ')).toBeNull()
  })
})
