import { describe, expect, it } from 'vitest'
import { MAX_PROBLEMS } from '@/lib/json-schema-problems'
import { humaniseMeta, metaProblems } from '@/lib/meta-schema'

/** The body the New schema dialog starts every schema from. */
const STARTING_POINT = { type: 'object', properties: {}, additionalProperties: false }

describe('schemaProblems', () => {
  it('accepts the schemas somebody is meant to write', () => {
    expect(metaProblems(STARTING_POINT)).toEqual([])
    expect(
      metaProblems({
        type: 'object',
        properties: {
          title: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          hero: { type: 'object', 'x-quillet': { ref: '*' } },
        },
        required: ['title'],
        additionalProperties: false,
      }),
    ).toEqual([])
  })

  /**
   * The reason the meta-schema is rewritten before it is used: it recurses
   * through `$dynamicRef`, which the validator does not implement, so without
   * the rewrite every one of these came back clean.
   */
  it('looks inside the schema, not only at its root', () => {
    expect(metaProblems({ type: 'object', properties: { a: { type: 'strng' } } })).toEqual([
      {
        path: 'properties.a.type',
        message: 'Use one of: array, boolean, integer, null, number, object, string.',
      },
    ])

    expect(metaProblems({ type: 'object', properties: { a: 5 } })).toEqual([
      { path: 'properties.a', message: 'Must be an object or a boolean.' },
    ])

    expect(
      metaProblems({ type: 'object', properties: { a: { type: 'array', items: 5 } } }),
    ).toEqual([{ path: 'properties.a.items', message: 'Must be an object or a boolean.' }])

    // Two levels down, which is as deep as a *simple* schema ever goes.
    expect(
      metaProblems({
        type: 'object',
        properties: { a: { type: 'object', properties: { b: { type: 'nope' } } } },
      }),
    ).toEqual([
      {
        path: 'properties.a.properties.b.type',
        message: 'Use one of: array, boolean, integer, null, number, object, string.',
      },
    ])
  })

  it('reports the root too, and one problem per place', () => {
    expect(metaProblems({ type: 'objekt', properties: { a: { type: 'strng' } } })).toEqual([
      {
        path: 'properties.a.type',
        message: 'Use one of: array, boolean, integer, null, number, object, string.',
      },
      {
        path: 'type',
        message: 'Use one of: array, boolean, integer, null, number, object, string.',
      },
    ])
  })

  it('reports the keyword that disagreed, not the branches above it', () => {
    // `"type": "objekt"` fails both halves of the meta-schema's `anyOf` — it is
    // neither a type name nor an array of them — under four levels of `allOf`
    // and `$ref`. One sentence, about the thing that was written.
    expect(metaProblems({ type: 'objekt' })).toHaveLength(1)
    expect(metaProblems({ type: 'object', required: 'title' })).toEqual([
      { path: 'required', message: 'Must be an array.' },
    ])
    expect(metaProblems({ type: 'object', properties: { a: { enum: 'x' } } })).toEqual([
      { path: 'properties.a.enum', message: 'Must be an array.' },
    ])
    expect(
      metaProblems({ type: 'object', properties: { a: { type: 'string', minLength: -1 } } }),
    ).toEqual([{ path: 'properties.a.minLength', message: '-1 is less than 0.' }])
  })

  it('says nothing at all about a schema that is not an object or a boolean', () => {
    // The meta-schema's own root type: a schema is an object or `true`/`false`.
    expect(metaProblems(5)).toEqual([{ path: '', message: 'Must be an object or a boolean.' }])
    expect(metaProblems(true)).toEqual([])
  })
})

/**
 * The mapping table, as a table. Through `humanise` rather than through
 * `schemaProblems` because two of these keywords — `required` and
 * `additionalProperties` — the meta-schema cannot be made to raise, and a table
 * with holes in it is not a table.
 */
describe('humanise', () => {
  const cases: [string, { keyword: string; error: string }, string][] = [
    [
      'a value outside an enum',
      { keyword: 'enum', error: 'Instance does not match any of ["array","boolean"].' },
      'Use one of: array, boolean.',
    ],
    [
      'one expected type',
      { keyword: 'type', error: 'Instance type "string" is invalid. Expected "array".' },
      'Must be an array.',
    ],
    [
      'several expected types',
      {
        keyword: 'type',
        error: 'Instance type "number" is invalid. Expected "object", "boolean".',
      },
      'Must be an object or a boolean.',
    ],
    [
      'a missing property',
      { keyword: 'required', error: 'Instance does not have required property "title".' },
      'Missing `title`.',
    ],
    [
      'a bad format',
      { keyword: 'format', error: 'String does not match format "uri-reference".' },
      'Must be a valid uri-reference.',
    ],
    [
      'a property the schema does not allow',
      {
        keyword: 'additionalProperties',
        error: 'Property "tagline" does not match additional properties schema.',
      },
      'Unknown keyword `tagline`.',
    ],
    [
      'anything else, as the library said it',
      { keyword: 'minimum', error: '-1 is less than 0.' },
      '-1 is less than 0.',
    ],
    [
      'anything else, made to end like a sentence',
      { keyword: 'pattern', error: ' Does not match the pattern ' },
      'Does not match the pattern.',
    ],
  ]

  for (const [name, error, expected] of cases) {
    it(`reads ${name} as a sentence`, () => {
      expect(humaniseMeta(error)).toBe(expected)
    })
  }

  it('falls back to the library’s own words when it cannot read the message', () => {
    expect(humaniseMeta({ keyword: 'enum', error: 'Something unexpected' })).toBe(
      'Something unexpected.',
    )
    expect(humaniseMeta({ keyword: 'type', error: 'Something unexpected' })).toBe(
      'Something unexpected.',
    )
  })
})

/**
 * The dialog calls this during render, on every keystroke, with whatever the
 * editor last parsed — so it has to behave like `schemaProblems` does: bounded,
 * and never the reason a screen fails to draw.
 */
describe('what a badly broken body cannot do to the dialog', () => {
  it('lists at most as many problems as the API would', () => {
    const properties = Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`p${at}`, 5]))

    expect(metaProblems({ type: 'object', properties })).toHaveLength(MAX_PROBLEMS)
  })

  it('says nothing rather than throwing, because it is called while somebody types', () => {
    // A body the validator cannot walk. The alternative to catching is a render
    // crash with no error boundary named, for advice the server will give again
    // the moment Create is pressed.
    const hostile = {
      type: 'object',
      get properties(): never {
        throw new Error('not a body anything can read')
      },
    }

    expect(metaProblems(hostile)).toEqual([])
  })
})
