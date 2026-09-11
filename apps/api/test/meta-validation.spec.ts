import {
  PATTERN_MAY_BACKTRACK,
  PATTERN_TOO_LONG,
  PATTERN_WILL_NOT_COMPILE,
  validateSchemaDocument,
} from '../src/schemas/meta-validation'

/** A schema whose only interesting part is the `pattern` under test. */
function withPattern(pattern: string): unknown {
  return {
    type: 'object',
    properties: { code: { type: 'string', pattern } },
  }
}

describe('the pattern linter', () => {
  /**
   * Shapes that can backtrack exponentially.
   *
   * Every one of these is a quantifier applied to something that can match the
   * same text in more than one way — which is what makes the number of ways to
   * fail grow with the length of the input rather than with the size of the
   * pattern. Node cannot time a regular expression out, so a forty-character
   * string against one of these takes the shared event loop with it.
   */
  const REFUSED = [
    ['a quantified group whose body is itself quantified', '^(a+)+$'],
    ['the same with a star', '^(a*)*$'],
    ['overlapping alternatives under a quantifier', '^(a|aa)+$'],
    ['a quantified group matching anything', '^(.*)*x$'],
    ['a backreference', '^(.*)\\1$'],
  ] as const

  it.each(REFUSED)('refuses %s', (_why, pattern) => {
    expect(validateSchemaDocument(withPattern(pattern))).toEqual({
      'content.properties.code.pattern': PATTERN_MAY_BACKTRACK,
    })
  })

  /**
   * The shapes real schemas are made of.
   *
   * The linter has to be conservative in both directions: a slug, a month, a
   * scheme, an address and a title case name are what authors actually write,
   * and a gate that refused them would be a gate authors work around.
   */
  const ACCEPTED = [
    ['a slug', '^[a-z0-9-]+$'],
    ['a year and month', '^\\d{4}-\\d{2}$'],
    ['a scheme, grouped but not repeated', '^(https?)://'],
    ['an address', '^[^@]+@[^@]+$'],
    // Nested by star height and safe by construction: each repetition has to
    // start with a space, so two of them can never claim the same characters.
    ['a title-case name', '^[A-Z][a-z]*( [A-Z][a-z]*)*$'],
  ] as const

  it.each(ACCEPTED)('accepts %s', (_why, pattern) => {
    expect(validateSchemaDocument(withPattern(pattern))).toBeNull()
  })

  it('keeps the length and compile checks in front of it', () => {
    expect(validateSchemaDocument(withPattern('a'.repeat(257)))).toEqual({
      'content.properties.code.pattern': PATTERN_TOO_LONG,
    })
    expect(validateSchemaDocument(withPattern('('))).toEqual({
      'content.properties.code.pattern': PATTERN_WILL_NOT_COMPILE,
    })
  })

  it('checks the keys of patternProperties the same way', () => {
    const content = {
      type: 'object',
      patternProperties: { '^(a+)+$': { type: 'string' } },
    }
    expect(validateSchemaDocument(content)).toEqual({
      'content.patternProperties.^(a+)+$': PATTERN_MAY_BACKTRACK,
    })
  })
})
