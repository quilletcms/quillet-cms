import { describe, expect, it } from 'vitest'
import { kindOf, pageNamesOf, KIND_LABEL, KINDS } from '@/lib/content-kind'

describe('kindOf', () => {
  it('calls a `_schemas/` body a schema, whatever else is true of it', () => {
    // The order of the test matters: a schema answers to no component, but one
    // that somehow did would still be a schema.
    expect(kindOf({ key: '_schemas/button', effectiveSchema: null }, new Set())).toBe('schema')
    expect(kindOf({ key: '_schemas/button', effectiveSchema: 'button' }, new Set())).toBe('schema')
  })

  it('calls a document with a component an instance, wherever it lives', () => {
    expect(kindOf({ key: 'landing/spring', effectiveSchema: 'hero' }, new Set())).toBe('instance')
    // A singleton's instance is an instance like any other: its key is a fact
    // about where it lives, not about what kind of thing it is.
    expect(kindOf({ key: '_singletons/settings', effectiveSchema: 'settings' }, new Set())).toBe(
      'instance',
    )
  })

  it('calls everything else a document', () => {
    expect(kindOf({ key: 'home_page', effectiveSchema: null }, new Set())).toBe('document')
    expect(kindOf({ key: 'notes/old_index', effectiveSchema: null }, new Set())).toBe('document')
  })
})

const PAGES = new Set(['landing-page'])

describe('kindOf, with pages', () => {
  it('calls an instance of a page component a page', () => {
    expect(kindOf({ key: 'pages/about', effectiveSchema: 'landing-page' }, PAGES)).toBe('page')
  })

  it('still calls an instance of any other component an instance', () => {
    expect(kindOf({ key: 'landing/hero', effectiveSchema: 'hero' }, PAGES)).toBe('instance')
  })

  it('calls a schema a schema even when its own name is a page component', () => {
    // The order is the rule: a key under `_schemas/` is a schema whatever else
    // is true of it.
    expect(kindOf({ key: '_schemas/landing-page', effectiveSchema: null }, PAGES)).toBe('schema')
  })

  it('is a document when nothing binds it', () => {
    expect(kindOf({ key: 'notes/plain', effectiveSchema: null }, PAGES)).toBe('document')
  })

  it('falls back to instance when the page set has not arrived', () => {
    // The listing is a separate query; until it answers, a page reads as the
    // instance it also is. Never as a document — that would move rows between
    // the tree's sections as a request settles.
    expect(kindOf({ key: 'pages/about', effectiveSchema: 'landing-page' }, new Set())).toBe(
      'instance',
    )
  })

  it('offers pages first', () => {
    expect(KINDS[0]).toBe('page')
  })
})

describe('pageNamesOf', () => {
  it('is the names the listing flagged, and no others', () => {
    expect(
      pageNamesOf([
        { name: 'landing-page', page: true },
        { name: 'hero', page: false },
      ]),
    ).toEqual(new Set(['landing-page']))
  })
})

describe('the offered kinds', () => {
  it('are in the order a reader meets them, and every one is named', () => {
    expect(KINDS).toEqual(['page', 'document', 'instance', 'schema'])
    // "Component instance", not "Instance": the New menu already calls it that,
    // and in the tree and the index — where a row could be any kind — an
    // unqualified "instance" says nothing about what it is an instance of.
    expect(KINDS.map((kind) => KIND_LABEL[kind])).toEqual([
      'Page',
      'Document',
      'Component instance',
      'Schema',
    ])
  })

  it('pluralises into the heading each section carries', () => {
    // The sections are the labels plus an `s`, which holds for all four.
    expect(KINDS.map((kind) => `${KIND_LABEL[kind]}s`)).toEqual([
      'Pages',
      'Documents',
      'Component instances',
      'Schemas',
    ])
  })
})
