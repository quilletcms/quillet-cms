import type { ErrorObject } from 'ajv'
import {
  fieldsFrom,
  MAX_FIELDS,
  MAX_STRING_LENGTH,
  oversizedStrings,
  STRING_TOO_LONG,
} from '../src/schemas/validate'

/** One ajv error at `instancePath`, with only the parts the mapping reads. */
function error(keyword: string, params: Record<string, unknown>, instancePath = ''): ErrorObject {
  return { keyword, params, instancePath, schemaPath: '#', message: 'ajv said something' }
}

describe('ajv errors as a field map', () => {
  it('keeps the first message per path and drops the rest', () => {
    expect(
      fieldsFrom([
        error('type', { type: 'string' }, '/title'),
        error('minLength', { limit: 3 }, '/title'),
      ]),
    ).toEqual({ 'content.title': 'Must be a string.' })
  })

  it('stops at the reported cap, however many ajv found', () => {
    const errors = Array.from({ length: MAX_FIELDS + 20 }, (_, index) =>
      error('type', { type: 'string' }, `/field${index}`),
    )
    expect(Object.keys(fieldsFrom(errors))).toHaveLength(MAX_FIELDS)
  })

  it('always says something, even about an error it cannot read', () => {
    expect(fieldsFrom([])).toEqual({ content: 'This body does not match its schema.' })
  })
})

describe('the string budget', () => {
  it('passes a body of ordinary strings', () => {
    expect(oversizedStrings({ title: 'A', faq: [{ answer: 'B' }] })).toBeNull()
  })

  it('names every oversized string by its path, arrays included', () => {
    const long = 'x'.repeat(MAX_STRING_LENGTH + 1)
    expect(oversizedStrings({ title: long, faq: [{ answer: 'ok' }, { answer: long }] })).toEqual({
      'content.title': STRING_TOO_LONG,
      'content.faq.1.answer': STRING_TOO_LONG,
    })
  })

  it('lets a string of exactly the budget through', () => {
    expect(oversizedStrings({ title: 'x'.repeat(MAX_STRING_LENGTH) })).toBeNull()
  })
})
