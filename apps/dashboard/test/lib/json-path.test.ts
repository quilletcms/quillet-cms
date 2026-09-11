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

  it("reads the document's own fields and nothing inherited from Object.prototype", () => {
    expect(getAtPath({}, 'toString')).toBeUndefined()
    expect(getAtPath({ hero: {} }, 'hero.__proto__')).toBeUndefined()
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

  // `JSON.parse` accepts a `"__proto__"` key and stores it as ordinary data, so
  // a document may carry one — and a plain assignment would hand it to
  // `Object.prototype`'s accessor instead of writing it down.
  it('stores a literal __proto__ as data and never touches Object.prototype', () => {
    const next = setAtPath({}, '__proto__', { polluted: true }) as Record<string, unknown>
    expect(Object.hasOwn(next, '__proto__')).toBe(true)
    expect(getAtPath(next, '__proto__')).toEqual({ polluted: true })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
