import { describe, expect, it } from 'vitest'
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
    ['', 'The document ends before it is finished — a bracket or brace is still open.'],
    ['{"a": "x', 'The document ends before it is finished — a bracket or brace is still open.'],
  ])('treats %j as a document that stopped early', (text, expected) => {
    expect(describeJsonError(text)!.message).toBe(expected)
  })

  it('says only that the text is not JSON when the engine says something else', () => {
    expect(describeJsonError('{"a":1}}')!.message).toBe('Line 1, column 8: this is not valid JSON.')
    expect(describeJsonError('nope')!.message).toBe('Line 1, column 1: this is not valid JSON.')
  })

  it('never repeats the engine', () => {
    for (const text of ['{"a": 1,}', '{', 'nope', '{"a": tru}', '{"a":1}}']) {
      expect(describeJsonError(text)!.message).not.toMatch(/JSON\.parse|SyntaxError|position \d+/)
    }
  })

  it('answers null for JSON that parses', () => {
    expect(describeJsonError('{"a": 1}')).toBeNull()
  })
})
