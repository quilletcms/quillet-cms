import { describe, expect, it } from 'vitest'
import { getAtPath, setAtPath } from '@/lib/json-path'

describe('getAtPath', () => {
  it('reads a nested value by its dotted path', () => {
    expect(getAtPath({ hero: { sub: 'B' } }, 'hero.sub')).toBe('B')
  })

  it('answers undefined for a path that is not there', () => {
    expect(getAtPath({ hero: {} }, 'hero.sub')).toBeUndefined()
    expect(getAtPath('# md', 'hero.sub')).toBeUndefined()
  })
})

describe('setAtPath', () => {
  it('writes a value without touching the rest of the document', () => {
    const before = { title: 'A', hero: { sub: 'B' } }
    expect(setAtPath(before, 'hero.cta', 'C')).toEqual({ title: 'A', hero: { sub: 'B', cta: 'C' } })
    // The original is left alone: the draft is replaced, never edited in place.
    expect(before).toEqual({ title: 'A', hero: { sub: 'B' } })
  })

  it('creates the objects on the way to the path', () => {
    expect(setAtPath({}, 'a.b.c', 1)).toEqual({ a: { b: { c: 1 } } })
  })

  it('replaces a value that is standing where an object has to go', () => {
    expect(setAtPath({ hero: 'not an object' }, 'hero.sub', 'B')).toEqual({ hero: { sub: 'B' } })
    expect(setAtPath(null, 'a', 1)).toEqual({ a: 1 })
  })
})
