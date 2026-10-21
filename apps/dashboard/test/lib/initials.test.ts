import { describe, expect, it } from 'vitest'
import { initials } from '@/lib/initials'

describe('initials', () => {
  it('takes the first letter of the first two words', () => {
    expect(initials('Acme Marketing')).toBe('AM')
    expect(initials('Igor Kozakov')).toBe('IK')
    expect(initials('Acme Marketing Site')).toBe('AM')
  })

  it('takes one letter from a one-word name', () => {
    expect(initials('Acme')).toBe('A')
    expect(initials('  igor  ')).toBe('I')
  })

  it('keeps a letter outside the basic plane whole', () => {
    expect(initials('𝒜cme')).toBe('𝒜')
  })

  it('is empty for a name with no letters in it', () => {
    expect(initials('   ')).toBe('')
  })
})
