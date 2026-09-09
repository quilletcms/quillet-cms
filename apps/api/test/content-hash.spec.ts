import { createHash } from 'node:crypto'
import { contentHash } from '../src/documents/content-hash'

describe('contentHash', () => {
  it('is a hex sha256', () => {
    expect(contentHash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ignores the order the keys were written in', () => {
    // The reason the hash is canonical at all: a JSON editor, a `JSON.parse`
    // round-trip and a CLI serialiser all reorder keys, and every one of them
    // would otherwise look like a content change to the diff.
    expect(contentHash({ a: 1, b: 2 })).toBe(contentHash({ b: 2, a: 1 }))
    expect(contentHash({ outer: { a: 1, b: [{ x: 1, y: 2 }] } })).toBe(
      contentHash({ outer: { b: [{ y: 2, x: 1 }], a: 1 } }),
    )
  })

  it('keeps the order of an array, which is content and not layout', () => {
    expect(contentHash([1, 2])).not.toBe(contentHash([2, 1]))
  })

  it('separates values that stringify alike', () => {
    expect(contentHash('1')).not.toBe(contentHash(1))
    expect(contentHash(null)).not.toBe(contentHash('null'))
    expect(contentHash({ a: 1 })).not.toBe(contentHash('{"a":1}'))
  })

  it('hashes the markdown and text bodies it is also given', () => {
    expect(contentHash('# Hello')).toBe(
      createHash('sha256').update(JSON.stringify('# Hello')).digest('hex'),
    )
    expect(contentHash('# Hello')).not.toBe(contentHash('# hello'))
  })

  it('is stable across calls and across equal values', () => {
    const value = { title: 'Hi', tags: ['a', 'b'], nested: { n: null, deep: [1, { z: true }] } }
    expect(contentHash(value)).toBe(contentHash(structuredClone(value)))
  })

  it('does not confuse a key with a value that looks like the delimiter', () => {
    // Both would be `a:1,b:2` without the quoting the canonical form keeps.
    expect(contentHash({ 'a:1': 2 })).not.toBe(contentHash({ a: '1:2' }))
    expect(contentHash({ a: 1, b: 2 })).not.toBe(contentHash({ 'a":1,"b': 2 }))
  })
})
