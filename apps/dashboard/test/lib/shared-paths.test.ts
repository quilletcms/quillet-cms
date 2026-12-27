import { describe, expect, it } from 'vitest'
import { sharedPathsOf, wholePathsOf } from '@/lib/shared-paths'

describe('the paths a component shares across locales', () => {
  it('collects a root field marked not translatable', () => {
    expect(
      sharedPathsOf({
        type: 'object',
        properties: {
          headline: { type: 'string' },
          sku: { type: 'string', 'x-quillet': { translatable: false } },
        },
      }),
    ).toEqual(new Set(['sku']))
  })

  it('goes into a group and an embedded component', () => {
    expect(
      sharedPathsOf(
        {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
            },
            cta: { $ref: 'cta' },
          },
        },
        {
          cta: {
            type: 'object',
            properties: { href: { type: 'string', 'x-quillet': { translatable: false } } },
          },
        },
      ),
    ).toEqual(new Set(['meta.sku', 'cta.href']))
  })

  it('stops at a shared path rather than naming what is under it', () => {
    // The whole subtree comes from the default locale, so a path under a shared
    // path is the same fact said twice — and the editor draws nothing there at
    // all, so there is nothing for the deeper path to be about.
    expect(
      sharedPathsOf({
        type: 'object',
        properties: {
          meta: {
            type: 'object',
            'x-quillet': { translatable: false },
            properties: { sku: { type: 'string' } },
          },
        },
      }),
    ).toEqual(new Set(['meta']))
  })

  it('is inert inside an array: a translated list is the translation’s whole list', () => {
    expect(
      sharedPathsOf(
        {
          type: 'object',
          properties: {
            sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } },
          },
        },
        {
          hero: {
            type: 'object',
            properties: { sku: { type: 'string', 'x-quillet': { translatable: false } } },
          },
        },
      ),
    ).toEqual(new Set())
  })

  it('settles on a component that references itself rather than recursing for ever', () => {
    expect(
      sharedPathsOf(
        { type: 'object', properties: { self: { $ref: 'page' } } },
        { page: { type: 'object', properties: { self: { $ref: 'page' } } } },
      ),
    ).toEqual(new Set())
  })

  it('says nothing about a component the closure has not got', () => {
    // A schema still in flight is not a schema with no shared fields — but it
    // is also not a reason to throw while somebody types. The editor asks again
    // once the closure is whole.
    expect(sharedPathsOf({ type: 'object', properties: { cta: { $ref: 'cta' } } }, {})).toEqual(
      new Set(),
    )
  })
})

describe('the paths a component falls back at whole', () => {
  it('collects every plural, at the root, in a group and in an embedded component', () => {
    const plural = { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } }
    expect(
      wholePathsOf(
        {
          type: 'object',
          properties: {
            title: { type: 'string', 'x-quillet': { widget: 'template' } },
            items: plural,
            cart: { type: 'object', properties: { left: plural } },
            summary: { $ref: 'summary' },
            sections: { type: 'array', items: { oneOf: [{ $ref: 'summary' }] } },
          },
        },
        { summary: { type: 'object', properties: { total: plural } } },
      ),
    ).toEqual(new Set(['items', 'cart.left', 'summary.total']))
  })

  it('names none for a component with no plural', () => {
    expect(wholePathsOf({ type: 'object', properties: { title: { type: 'string' } } })).toEqual(
      new Set(),
    )
  })
})
