import { describe, expect, it, vi } from 'vitest'
import { describeJsonError } from '@/lib/json-parse-error'

describe('describeJsonError', () => {
  it.each([
    ['{"a": 1,}', 'Line 1, column 9: a property name was expected here.'],
    ['{"a" 1}', 'Line 1, column 6: a colon was expected after the property name.'],
    ['{', 'The document ends before it is finished — a bracket or brace is still open.'],
    ['{"a": 1 "b": 2}', 'Line 1, column 9: a comma or a closing brace was expected here.'],
  ])('says %j in plain words', (text, expected) => {
    expect(describeJsonError(text)!.message).toBe(expected)
  })

  it('counts lines and columns from the text, not from the engine', () => {
    const text = '{\n  "a": 1,\n  "b"\n}'
    expect(describeJsonError(text)).toEqual({
      message: 'Line 4, column 1: a colon was expected after the property name.',
      pos: 18,
    })
  })

  it.each([
    ['{"a": 1,', 'The document ends before it is finished — a bracket or brace is still open.'],
    ['[1,', 'The document ends before it is finished — a bracket or brace is still open.'],
    ['{"a": "x', 'The document ends before it is finished — a bracket or brace is still open.'],
  ])('treats %j as a document that stopped early', (text, expected) => {
    expect(describeJsonError(text)!.message).toBe(expected)
  })

  // Nothing is open in an empty document, so "still open" would be a lie.
  it.each([
    ['', 'The document is empty.'],
    ['   \n', 'The document is empty.'],
  ])('calls %j empty rather than unfinished', (text, expected) => {
    expect(describeJsonError(text)).toEqual({ message: expected, pos: 0 })
  })

  it('names a bracket, not a brace, inside an array', () => {
    expect(describeJsonError('[1 2]')!.message).toBe(
      'Line 1, column 4: a comma or a closing bracket was expected here.',
    )
    expect(describeJsonError('{"a":[1,2}')!.message).toBe(
      'Line 1, column 10: a comma or a closing bracket was expected here.',
    )
  })

  it('says only that the text is not JSON when the engine says something else', () => {
    expect(describeJsonError('{"a":1}}')!.message).toBe('Line 1, column 8: this is not valid JSON.')
    expect(describeJsonError('{"a": 01}')!.message).toBe(
      'Line 1, column 8: this is not valid JSON.',
    )
  })

  // V8's `Unexpected token` shape carries no offset. Claiming "line 1, column
  // 1" for a problem on line 2 is the confident lie this module exists to
  // remove, so with no offset there are no coordinates.
  it.each([['nope'], ['{"a": tru}'], ['{\n  "a": tru\n}'], ['{"a": .5}']])(
    'claims no coordinates for %j when the engine gave none',
    (text) => {
      expect(describeJsonError(text)).toEqual({ message: 'This is not valid JSON.', pos: 0 })
    },
  )

  it('does not parse again when handed the error the parse threw', () => {
    const text = '{"a" 1}'
    let thrown: unknown
    try {
      JSON.parse(text)
    } catch (error) {
      thrown = error
    }
    const parse = vi.spyOn(JSON, 'parse')
    try {
      expect(describeJsonError(text, thrown)!.message).toBe(
        'Line 1, column 6: a colon was expected after the property name.',
      )
      expect(parse).not.toHaveBeenCalled()
    } finally {
      parse.mockRestore()
    }
  })

  it('never repeats the engine', () => {
    for (const text of ['{"a": 1,}', '{', 'nope', '{"a": tru}', '{"a":1}}', '[1 2]', '']) {
      expect(describeJsonError(text)!.message).not.toMatch(/JSON\.parse|SyntaxError|position \d+/)
    }
  })

  it('answers null for JSON that parses', () => {
    expect(describeJsonError('{"a": 1}')).toBeNull()
  })
})
