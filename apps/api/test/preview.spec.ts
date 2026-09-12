import { PREVIEW_LIMIT, previewFieldOf, previewOf } from '../src/schemas/preview'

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
})
