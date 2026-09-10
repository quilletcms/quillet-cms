import { describe, expect, it } from 'vitest'
import { safeRedirect } from '@/lib/safe-redirect'

describe('safeRedirect', () => {
  it('keeps a same-document path, search string and all', () => {
    expect(safeRedirect('/p/acme/docs?prefix=blog%2F')).toBe('/p/acme/docs?prefix=blog%2F')
  })

  it('falls back to the dashboard when there is nothing to go back to', () => {
    expect(safeRedirect(undefined)).toBe('/')
    expect(safeRedirect('')).toBe('/')
  })

  it.each([
    'https://evil.example/steal',
    'http://evil.example',
    'javascript:alert(1)',
    '//evil.example/steal',
    '/\\evil.example/steal',
    'p/acme',
  ])('refuses %s', (target) => {
    expect(safeRedirect(target)).toBe('/')
  })
})
