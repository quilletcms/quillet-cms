import type { ErrorObject } from 'ajv'
import { fieldOf, humanise } from '../src/schemas/humanise'

/**
 * One ajv error, with only the parts either function reads.
 *
 * ajv's own `ErrorObject` also carries `schemaPath`, the schema fragment and
 * the data that failed; none of them reaches a message, so a fixture that had
 * to supply them would say the opposite.
 */
function error(keyword: string, params: Record<string, unknown>, instancePath = ''): ErrorObject {
  return { keyword, params, instancePath, schemaPath: '#', message: 'ajv said something' }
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
    const failure = {
      keyword: 'oneOf',
      instancePath: '/sections/0',
      schemaPath: '#/properties/sections/items/oneOf',
      params: { passingSchemas: null },
      message: 'must match exactly one schema in oneOf',
      parentSchema: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }, { $ref: 'faq' }] },
    } as unknown as ErrorObject

    expect(fieldOf(failure)).toBe('content.sections.0')
    expect(humanise(failure)).toBe('Must be one of: hero, cta, faq — say which with `_component`.')
  })

  it('falls back to a plain sentence when the branches are not bare names', () => {
    const failure = {
      keyword: 'oneOf',
      instancePath: '/sections/0',
      schemaPath: '#/properties/sections/items/oneOf',
      params: { passingSchemas: null },
      message: 'must match exactly one schema in oneOf',
      parentSchema: { oneOf: [{ type: 'string' }, { type: 'number' }] },
    } as unknown as ErrorObject

    expect(humanise(failure)).toBe('This value does not match any of the allowed shapes.')
  })
})

describe('the field an ajv error names', () => {
  it('dots a JSON pointer under content, array indexes included', () => {
    expect(fieldOf(error('type', { type: 'string' }, '/faq/2/answer'))).toBe('content.faq.2.answer')
  })

  it('names the body itself when the root is what failed', () => {
    expect(fieldOf(error('type', { type: 'object' }))).toBe('content')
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
