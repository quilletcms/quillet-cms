import { describe, expect, it } from 'vitest'
import { slugFromName } from '@/lib/slug'

describe('slugFromName', () => {
  it.each([
    ['Acme Marketing', 'acme-marketing'],
    ['  Acme   Marketing  ', 'acme-marketing'],
    ['Café Crème', 'cafe-creme'],
    ['Zürich & Genève!', 'zurich-geneve'],
    ['ACME---Site', 'acme-site'],
    ['--Acme--', 'acme'],
    ['2026 Launch', '2026-launch'],
    ['Проект', ''],
    ['日本語', ''],
    ['!!!', ''],
    ['', ''],
  ])('derives %j as %j', (name, slug) => expect(slugFromName(name)).toBe(slug))

  it('cuts to 64 characters and never ends on a hyphen', () => {
    const slug = slugFromName(`${'a'.repeat(63)} b`)
    expect(slug).toBe('a'.repeat(63))
    expect(slugFromName('x'.repeat(80))).toHaveLength(64)
  })

  it('only produces what the create form accepts', () => {
    for (const name of ['Acme', 'Café 2', 'a b c', 'Ünïcödé Ñame']) {
      expect(slugFromName(name)).toMatch(/^[a-z0-9][a-z0-9-]*$/)
    }
  })
})
