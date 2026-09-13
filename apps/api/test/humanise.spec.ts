import type { ErrorObject } from 'ajv'
import { fieldOf, humanise, SAY_WHICH_COMPONENT } from '../src/schemas/humanise'

/**
 * One ajv error, with only the parts either function reads.
 *
 * `parentSchema` is one of them, and the only one: the `oneOf` case reads the
 * branches off the node ajv attached under `verbose`. `schemaPath`, `schema`
 * and the data that failed reach no message at all, so a fixture that had to
 * supply them would say the opposite.
 */
function error(
  keyword: string,
  params: Record<string, unknown>,
  instancePath = '',
  parentSchema?: Record<string, unknown>,
): ErrorObject {
  return {
    keyword,
    params,
    instancePath,
    schemaPath: '#',
    message: 'ajv said something',
    ...(parentSchema ? { parentSchema } : {}),
  } as unknown as ErrorObject
}

describe('humanising an ajv error', () => {
  it.each([
    ['required', { missingProperty: 'title' }, 'Missing `title`.'],
    ['type', { type: 'number' }, 'Must be a number.'],
    ['type', { type: ['string', 'null'] }, 'Must be a string or null.'],
    ['enum', { allowedValues: ['a', 'b'] }, 'Use one of: a, b.'],
    ['minLength', { limit: 3 }, 'Use at least 3 characters.'],
    ['maxLength', { limit: 80 }, 'Use at most 80 characters.'],
    ['minimum', { limit: 1 }, 'Must be at least 1.'],
    ['maximum', { limit: 10 }, 'Must be at most 10.'],
    ['pattern', { pattern: '^a' }, 'Does not match the expected format.'],
    ['additionalProperties', { additionalProperty: 'extra' }, 'Unknown field `extra`.'],
    ['unevaluatedProperties', { unevaluatedProperty: 'extra' }, 'Unknown field `extra`.'],
    ['format', { format: 'email' }, 'Must be a valid email.'],
    ['const', { allowedValue: 'hero' }, 'Must be `hero`.'],
    ['minItems', { limit: 1 }, 'Use at least 1 item.'],
    ['minItems', { limit: 2 }, 'Use at least 2 items.'],
    ['maxItems', { limit: 5 }, 'Use at most 5 items.'],
    ['exclusiveMinimum', { limit: 0 }, 'Invalid value.'],
  ])('turns %s into a sentence', (keyword, params, expected) => {
    expect(humanise(error(keyword, params))).toBe(expected)
  })

  it('never quotes ajv at the reader', () => {
    expect(humanise(error('unheardOf', {}))).toBe('Invalid value.')
  })

  it('names the components a block list allows, and how to say which', () => {
    // What ajv reports for a `oneOf` in `items` position, with `verbose: true`:
    // `parentSchema` is the node that holds the `oneOf`, so the names are there.
    const failure = error('oneOf', { passingSchemas: null }, '/sections/0', {
      oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }, { $ref: 'faq' }],
    })

    expect(fieldOf(failure)).toBe('content.sections.0')
    expect(humanise(failure)).toBe('Must be one of: hero, cta, faq — say which with `_component`.')
  })

  it('falls back to a plain sentence when the branches are not bare names', () => {
    const failure = error('oneOf', { passingSchemas: null }, '/sections/0', {
      oneOf: [{ type: 'string' }, { type: 'number' }],
    })

    expect(humanise(failure)).toBe('This value does not match any of the allowed shapes.')
  })

  it('falls back when `verbose` left no node to read the branches from', () => {
    expect(humanise(error('oneOf', { passingSchemas: null }, '/sections/0'))).toBe(
      'This value does not match any of the allowed shapes.',
    )
  })
})

describe('the field an ajv error names', () => {
  it('dots a JSON pointer under content, array indexes included', () => {
    expect(fieldOf(error('type', { type: 'string' }, '/faq/2/answer'))).toBe('content.faq.2.answer')
  })

  it('names the body itself when the root is what failed', () => {
    expect(fieldOf(error('type', { type: 'object' }))).toBe('content')
  })

  it('asks an unnamed block which component it is, at the block', () => {
    // A block list of several components requires the marker (§4.2), so this
    // `required` is the one that is not about a field the author forgot: it is
    // about which of the list's components the block is, and the control that
    // fixes it is the block itself.
    const missing = error('required', { missingProperty: '_component' }, '/sections/2')
    expect(humanise(missing)).toBe(SAY_WHICH_COMPONENT)
    expect(fieldOf(missing)).toBe('content.sections.2')
  })

  it('points required and the unknown-field keywords at the property, not its parent', () => {
    expect(fieldOf(error('required', { missingProperty: 'title' }))).toBe('content.title')
    expect(fieldOf(error('additionalProperties', { additionalProperty: 'extra' }, '/meta'))).toBe(
      'content.meta.extra',
    )
    expect(fieldOf(error('unevaluatedProperties', { unevaluatedProperty: 'extra' }, '/meta'))).toBe(
      'content.meta.extra',
    )
  })

  it('unescapes the pointer, so a key with a slash in it stays one segment', () => {
    expect(fieldOf(error('type', { type: 'string' }, '/a~1b/~0c'))).toBe('content.a/b.~c')
  })
})
