import { describe, expect, it } from 'vitest'
import { isValidKey, KEY_MESSAGE } from '@/lib/key'

describe('isValidKey', () => {
  it('accepts a slash path of lowercase segments', () => {
    expect(isValidKey('landing/hero')).toBe(true)
    expect(isValidKey('docs/guides/getting-started')).toBe(true)
    expect(isValidKey('a')).toBe(true)
    expect(isValidKey('v1.2/notes_2024-01')).toBe(true)
  })

  it('refuses anything that is not the API grammar', () => {
    expect(isValidKey('')).toBe(false)
    expect(isValidKey('Docs/X')).toBe(false)
    expect(isValidKey('/docs')).toBe(false)
    expect(isValidKey('docs/')).toBe(false)
    expect(isValidKey('docs//intro')).toBe(false)
    expect(isValidKey('docs/ intro')).toBe(false)
    // A segment has to start on a letter or a number, which is what makes `..`
    // and `.hidden` unspellable rather than filtered out afterwards.
    expect(isValidKey('docs/../secrets')).toBe(false)
    expect(isValidKey('.hidden')).toBe(false)
    expect(isValidKey('_private/notes')).toBe(false)
  })

  it('allows _index only as the final segment', () => {
    expect(isValidKey('_index')).toBe(true)
    expect(isValidKey('docs/_index')).toBe(true)
    expect(isValidKey('docs/_index/intro')).toBe(false)
  })

  it('holds the API limits: 512 characters and 16 segments', () => {
    expect(isValidKey('a'.repeat(512))).toBe(true)
    expect(isValidKey('a'.repeat(513))).toBe(false)
    expect(isValidKey(Array(16).fill('a').join('/'))).toBe(true)
    expect(isValidKey(Array(17).fill('a').join('/'))).toBe(false)
  })

  it('says how a key may be spelled, in one sentence', () => {
    expect(KEY_MESSAGE).toMatch(/lowercase/)
  })
})
