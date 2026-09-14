import { describe, expect, it } from 'vitest'
import { kindOf, KIND_LABEL, KINDS } from '@/lib/content-kind'

describe('kindOf', () => {
  it('calls a `_schemas/` body a schema, whatever else is true of it', () => {
    // The order of the test matters: a schema answers to no component, but one
    // that somehow did would still be a schema.
    expect(kindOf({ key: '_schemas/button', effectiveSchema: null })).toBe('schema')
    expect(kindOf({ key: '_schemas/button', effectiveSchema: 'button' })).toBe('schema')
  })

  it('calls a document with a component an instance, wherever it lives', () => {
    expect(kindOf({ key: 'landing/spring', effectiveSchema: 'hero' })).toBe('instance')
    // A singleton's instance is an instance like any other: its key is a fact
    // about where it lives, not about what kind of thing it is.
    expect(kindOf({ key: '_singletons/settings', effectiveSchema: 'settings' })).toBe('instance')
  })

  it('calls everything else a document', () => {
    expect(kindOf({ key: 'home_page', effectiveSchema: null })).toBe('document')
    expect(kindOf({ key: 'notes/old_index', effectiveSchema: null })).toBe('document')
  })
})

describe('the offered kinds', () => {
  it('are in the order a reader meets them, and every one is named', () => {
    expect(KINDS).toEqual(['document', 'instance', 'schema'])
    // "Component instance", not "Instance": the New menu already calls it that,
    // and in the sidebar and the index — where a row could be any kind — an
    // unqualified "instance" says nothing about what it is an instance of.
    expect(KINDS.map((kind) => KIND_LABEL[kind])).toEqual([
      'Document',
      'Component instance',
      'Schema',
    ])
  })

  it('pluralises into the heading each section carries', () => {
    // The sections are the labels plus an `s`, which holds for all three.
    expect(KINDS.map((kind) => `${KIND_LABEL[kind]}s`)).toEqual([
      'Documents',
      'Component instances',
      'Schemas',
    ])
  })
})
