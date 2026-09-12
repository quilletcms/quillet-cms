// @vitest-environment-options { "url": "http://localhost:3000/p/acme/docs/landing/hero" }
import { describe, expect, it } from 'vitest'
import { schemaProblems } from '@/lib/schema-validate'

/**
 * The validator library resolves a bare schema id against the page's address
 * in a browser, and fixes that address when it is imported. On
 * `/p/acme/docs/landing/hero`, registering the closure member `hero` landed on
 * the page's own URL — where the root schema already sat — and the duplicate
 * threw, so a document named after its schema was checked against nothing.
 * jsdom sits at the origin, where no name can collide, which is why this file's
 * environment starts at that address (the option above) before anything is
 * imported.
 */

const HERO = {
  type: 'object',
  properties: { title: { type: 'string' }, subtitle: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

describe('a document named after its own schema', () => {
  it('is checked wherever the page is', () => {
    expect(schemaProblems(HERO, { subtitle: 'Hi' }, { hero: HERO })).toEqual([
      { path: 'content.title', message: 'Missing `title`.' },
    ])
  })

  it('still resolves a bare $ref to a schema in the closure', () => {
    const page = {
      type: 'object',
      properties: { hero: { $ref: 'hero' } },
    }
    expect(schemaProblems(page, { hero: { subtitle: 'Hi' } }, { hero: HERO })).toEqual([
      { path: 'content.hero.title', message: 'Missing `title`.' },
    ])
  })
})
