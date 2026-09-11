import { describe, expect, it } from 'vitest'
import { locate } from '@/lib/json-locate'

/** What `locate` found, as the text it covers — which is what a marker shows. */
function marked(text: string, path: string[]): string | null {
  const range = locate(text, path)
  return range ? text.slice(range.from, range.to) : null
}

describe('finding a path in JSON text', () => {
  const NESTED = '{\n  "title": "Hello",\n  "meta": {\n    "author": "Ada"\n  }\n}'

  it('marks a top-level field where it is named', () => {
    expect(marked(NESTED, ['title'])).toBe('"title"')
  })

  it('walks into a nested object', () => {
    expect(marked(NESTED, ['meta', 'author'])).toBe('"author"')
  })

  it('counts array elements by index, and marks the element itself', () => {
    const text = '{"faq": [{"answer": "a"}, {"answer": 3}]}'
    expect(marked(text, ['faq', '1', 'answer'])).toBe('"answer"')
    expect(marked(text, ['faq', '0'])).toBe('{"answer": "a"}')
  })

  it('reads an escaped key as the name somebody typed', () => {
    const text = '{"a\\"b": 1, "c": 2}'
    expect(marked(text, ['a"b'])).toBe('"a\\"b"')
  })

  it('is not fooled by braces and colons inside strings', () => {
    const text = '{"note": "{ \\"title\\": not really }", "title": 5}'
    expect(marked(text, ['title'])).toBe('"title"')
  })

  it('marks the opening brace of the object a missing field belongs to', () => {
    const range = locate('{\n  "meta": {\n    "author": "Ada"\n  }\n}', ['meta', 'title'])
    expect(range).not.toBeNull()
    expect(range!.to - range!.from).toBe(1)
    expect('{\n  "meta": {\n    "author": "Ada"\n  }\n}'.slice(range!.from, range!.to)).toBe('{')
  })

  it('marks the start of the body itself for the empty path', () => {
    expect(marked('  {"title": "Hello"}', [])).toBe('{')
  })

  it('answers nothing when the way there does not exist', () => {
    expect(locate('{"meta": "not an object"}', ['meta', 'author'])).toBeNull()
    expect(locate('{"faq": []}', ['faq', '0', 'answer'])).toBeNull()
    expect(locate('not json at all', ['title'])).toBeNull()
  })

  it('finds a field after one whose value is an object or an array', () => {
    const text = '{"meta": {"a": [1, {"b": 2}]}, "title": "x"}'
    expect(marked(text, ['title'])).toBe('"title"')
  })
})
