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

/** The two errors a block list produces about one item: the branch, then the wrapper. */
function branchAndWrapper(instancePath: string, allowed: string[]): ErrorObject[] {
  return [
    error('const', { allowedValue: allowed[0] }, `${instancePath}/_component`),
    {
      ...error('oneOf', { passingSchemas: null }, instancePath),
      parentSchema: { oneOf: allowed.map((name) => ({ $ref: name })) },
    } as unknown as ErrorObject,
  ]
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

  it('never blames `_component` for the branch a block list rejected', () => {
    // The block says `hero`, `hero` is allowed, and the `const` error is the
    // *other* branch refusing it. Filed by instance path it would land on the
    // one control the editor did not get wrong and cannot fix.
    expect(fieldsFrom(branchAndWrapper('/sections/0', ['cta', 'hero']))).toEqual({
      'content.sections.0': 'Must be one of: cta, hero — say which with `_component`.',
    })
  })

  it('still names `_component` when nothing wrapped it', () => {
    // No `oneOf` above it: the body itself claims to be something it is not,
    // and the name is the field to fix.
    expect(fieldsFrom([error('const', { allowedValue: 'row' }, '/_component')])).toEqual({
      'content._component': 'Must be `row`.',
    })
  })

  it('keeps a `const` on any other field, wrapped or not', () => {
    expect(
      fieldsFrom([
        error('const', { allowedValue: 'eur' }, '/price/currency'),
        {
          ...error('oneOf', { passingSchemas: null }, '/price'),
          parentSchema: { oneOf: [{ $ref: 'money' }] },
        } as unknown as ErrorObject,
      ]),
    ).toEqual({
      'content.price.currency': 'Must be `eur`.',
      'content.price': 'Must be one of: money — say which with `_component`.',
    })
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
