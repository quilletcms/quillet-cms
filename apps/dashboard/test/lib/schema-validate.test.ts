import { describe, expect, it } from 'vitest'
import { mergeProblems } from '@/lib/json-schema-problems'
import { bareRefNames } from '@/lib/schema-refs'
import { fieldOf, humanise, schemaProblems } from '@/lib/schema-validate'

/**
 * One of the validator's output units, with only the parts either function
 * reads. The library also carries `keywordLocation`; nothing in a *sentence*
 * comes from it — the keyword's own value is passed beside the unit instead —
 * so a fixture that supplied one would say the opposite.
 */
function unit(keyword: string, error: string, instanceLocation = '#') {
  return { keyword, error, instanceLocation }
}

/**
 * The API's own table (`apps/api/test/humanise.spec.ts`), row for row.
 *
 * Copied rather than shared: the two run against different validators — ajv on
 * the server, `@cfworker/json-schema` here — and the whole point is that an
 * editor reads the same sentence whichever one spoke. A row that drifts here is
 * a client-side message the server would never send.
 */
describe('humanising a validation failure', () => {
  it.each([
    [
      'required',
      'Instance does not have required property "title".',
      ['title'],
      'Missing `title`.',
    ],
    [
      'type',
      'Instance type "string" is invalid. Expected "number".',
      'number',
      'Must be a number.',
    ],
    [
      'type',
      'Instance type "number" is invalid. Expected "string", "null".',
      ['string', 'null'],
      'Must be a string or null.',
    ],
    ['enum', 'Instance does not match any of ["a","b"].', ['a', 'b'], 'Use one of: a, b.'],
    ['minLength', 'String is too short (1 < 3).', 3, 'Use at least 3 characters.'],
    ['maxLength', 'String is too long (85 > 80).', 80, 'Use at most 80 characters.'],
    ['minimum', '0 is less than 1.', 1, 'Must be at least 1.'],
    ['maximum', '11 is greater than 10.', 10, 'Must be at most 10.'],
    ['pattern', 'String does not match pattern.', '^a', 'Does not match the expected format.'],
    [
      'additionalProperties',
      'Property "extra" does not match additional properties schema.',
      false,
      'Unknown field `extra`.',
    ],
    [
      'unevaluatedProperties',
      'Property "extra" does not match unevaluated properties schema.',
      false,
      'Unknown field `extra`.',
    ],
    ['format', 'String does not match format "email".', 'email', 'Must be a valid email.'],
    ['minItems', 'Array has too few items (0 < 1).', 1, 'Use at least 1 item.'],
    ['minItems', 'Array has too few items (1 < 2).', 2, 'Use at least 2 items.'],
    ['maxItems', 'Array has too many items (6 > 5).', 5, 'Use at most 5 items.'],
    ['exclusiveMinimum', '0 is less than 0.', 0, 'Invalid value.'],
  ])('turns %s into a sentence', (keyword, error, keywordValue, expected) => {
    expect(humanise(unit(keyword, error), keywordValue)).toBe(expected)
  })

  it('never quotes the validator at the reader', () => {
    expect(humanise(unit('unheardOf', 'Instance is bad.'), undefined)).toBe('Invalid value.')
  })

  /**
   * The schema is read through the failing keyword's location, and a location
   * that runs through `$ref` cannot be walked to. The message has to survive
   * that, so every row above is checked a second time with nothing but what the
   * library said.
   */
  it.each([
    ['type', 'Instance type "string" is invalid. Expected "number".', 'Must be a number.'],
    [
      'type',
      'Instance type "number" is invalid. Expected "string", "null".',
      'Must be a string or null.',
    ],
    ['enum', 'Instance does not match any of ["a","b"].', 'Use one of: a, b.'],
    ['minLength', 'String is too short (1 < 3).', 'Use at least 3 characters.'],
    ['maxLength', 'String is too long (85 > 80).', 'Use at most 80 characters.'],
    ['minimum', '0 is less than 1.', 'Must be at least 1.'],
    ['maximum', '11 is greater than 10.', 'Must be at most 10.'],
    ['minItems', 'Array has too few items (0 < 1).', 'Use at least 1 item.'],
    ['maxItems', 'Array has too many items (6 > 5).', 'Use at most 5 items.'],
    ['format', 'String does not match format "email".', 'Must be a valid email.'],
  ])('says the same about %s with no schema to read', (keyword, error, expected) => {
    expect(humanise(unit(keyword, error), undefined)).toBe(expected)
  })
})

describe('the field a validation failure names', () => {
  it('dots a JSON pointer under content, array indexes included', () => {
    expect(fieldOf(unit('type', 'Instance type "number" is invalid.', '#/faq/2/answer'))).toBe(
      'content.faq.2.answer',
    )
  })

  it('names the body itself when the root is what failed', () => {
    expect(fieldOf(unit('type', 'Instance type "string" is invalid.'))).toBe('content')
  })

  it('points required and the unknown-field keywords at the property, not its parent', () => {
    expect(fieldOf(unit('required', 'Instance does not have required property "title".'))).toBe(
      'content.title',
    )
    expect(
      fieldOf(
        unit(
          'additionalProperties',
          'Property "extra" does not match additional properties schema.',
          '#/meta',
        ),
      ),
    ).toBe('content.meta.extra')
    expect(
      fieldOf(
        unit(
          'unevaluatedProperties',
          'Property "extra" does not match unevaluated properties schema.',
          '#/meta',
        ),
      ),
    ).toBe('content.meta.extra')
  })

  it('unescapes the pointer, so a key with a slash in it stays one segment', () => {
    expect(fieldOf(unit('type', 'Instance type "number" is invalid.', '#/a~1b/~0c'))).toBe(
      'content.a/b.~c',
    )
  })
})

describe('checking a body against its schema', () => {
  it.each([
    [
      'a missing required property',
      { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
      {},
      [{ path: 'content.title', message: 'Missing `title`.' }],
    ],
    [
      'a property of the wrong type',
      { type: 'object', properties: { title: { type: 'string' } } },
      { title: 5 },
      [{ path: 'content.title', message: 'Must be a string.' }],
    ],
    [
      'a body that is not an object at all',
      { type: 'object', properties: {} },
      [],
      [{ path: 'content', message: 'Must be an object.' }],
    ],
    [
      'a field the schema did not name',
      {
        type: 'object',
        properties: { title: { type: 'string' } },
        additionalProperties: false,
      },
      { title: 'Hi', extra: 1 },
      [{ path: 'content.extra', message: 'Unknown field `extra`.' }],
    ],
    [
      'a value outside an enum',
      { type: 'object', properties: { tone: { enum: ['warm', 'cool'] } } },
      { tone: 'hot' },
      [{ path: 'content.tone', message: 'Use one of: warm, cool.' }],
    ],
    [
      'a string that is too short',
      { type: 'object', properties: { title: { type: 'string', minLength: 3 } } },
      { title: 'Hi' },
      [{ path: 'content.title', message: 'Use at least 3 characters.' }],
    ],
    [
      'a number under the minimum',
      { type: 'object', properties: { order: { type: 'number', minimum: 1 } } },
      { order: 0 },
      [{ path: 'content.order', message: 'Must be at least 1.' }],
    ],
    [
      'an array with too few items',
      { type: 'object', properties: { tags: { type: 'array', minItems: 1 } } },
      { tags: [] },
      [{ path: 'content.tags', message: 'Use at least 1 item.' }],
    ],
    [
      'a string that does not match its pattern',
      { type: 'object', properties: { slug: { type: 'string', pattern: '^[a-z]+$' } } },
      { slug: 'NOPE' },
      [{ path: 'content.slug', message: 'Does not match the expected format.' }],
    ],
    [
      'a value deep inside an array of objects',
      {
        type: 'object',
        properties: {
          faq: {
            type: 'array',
            items: { type: 'object', properties: { answer: { type: 'string' } } },
          },
        },
      },
      { faq: [{ answer: 'a' }, { answer: 'b' }, { answer: 3 }] },
      [{ path: 'content.faq.2.answer', message: 'Must be a string.' }],
    ],
  ])('reports %s the way the API does', (_what, schema, content, expected) => {
    expect(schemaProblems(schema, content)).toEqual(expected)
  })

  it('says nothing about a body that satisfies its schema', () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    }
    expect(schemaProblems(schema, { title: 'Hello' })).toEqual([])
  })

  it.each([
    ['a schema that is not an object', 'hero'],
    ['a schema that is null', null],
    ['a schema that is an array', [{ type: 'object' }]],
    ['a schema the validator cannot compile', { type: 'object', $ref: '#/$defs/nope' }],
  ])('stays quiet about %s rather than throwing', (_what, schema) => {
    expect(schemaProblems(schema, { title: 'Hello' })).toEqual([])
  })

  it('names at most fifty fields, as the API does', () => {
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (let n = 0; n < 80; n += 1) {
      properties[`f${n}`] = { type: 'string' }
      required.push(`f${n}`)
    }
    const problems = schemaProblems({ type: 'object', properties, required }, {})
    expect(problems).toHaveLength(50)
  })
})

describe('merging what the browser found with what the server said', () => {
  it('lets the server replace the browser at the same path, and sorts by path', () => {
    const client = [
      { path: 'content.title', message: 'Missing `title`.' },
      { path: 'content.body', message: 'Must be a string.' },
    ]
    const server = [{ path: 'content.title', message: 'Use at least 3 characters.' }]

    expect(mergeProblems(client, server)).toEqual([
      { path: 'content.body', message: 'Must be a string.' },
      { path: 'content.title', message: 'Use at least 3 characters.' },
    ])
  })

  it('keeps a server problem the browser knows nothing about', () => {
    const merged = mergeProblems([], [{ path: 'content.ref', message: 'No such document.' }])
    expect(merged).toEqual([{ path: 'content.ref', message: 'No such document.' }])
  })

  it('orders by the path itself, not by whatever the reader\u2019s locale collates', () => {
    // `localeCompare` would put `content.a` first — a collation reads `B` and
    // `a` as the same letter twice — and would do it differently in a different
    // locale. The order of a list of paths is not a reading of the words.
    const merged = mergeProblems(
      [
        { path: 'content.a', message: 'Must be a string.' },
        { path: 'content.B', message: 'Must be a number.' },
      ],
      [],
    )
    expect(merged.map((problem) => problem.path)).toEqual(['content.B', 'content.a'])
  })

  it('caps the list at fifty', () => {
    const client = Array.from({ length: 60 }, (_, n) => ({
      path: `content.f${String(n).padStart(2, '0')}`,
      message: 'Invalid value.',
    }))
    expect(mergeProblems(client, [])).toHaveLength(50)
  })
})

/**
 * A schema that names another by bare `$ref` — how one Quillet schema composes
 * a component (§2.1). The API registers the closure before it compiles; so does
 * this, and the two have to agree about a body either way round.
 */
describe('a schema that composes another by name', () => {
  const PAGE = {
    type: 'object',
    properties: { title: { type: 'string' }, cta: { $ref: 'cta' } },
    required: ['title'],
  }
  const CTA = {
    type: 'object',
    properties: { label: { type: 'string' } },
    required: ['label'],
  }

  it('checks the referenced schema when it is supplied', () => {
    expect(schemaProblems(PAGE, { title: 'Hi', cta: { label: 1 } }, { cta: CTA })).toEqual([
      { path: 'content.cta.label', message: 'Must be a string.' },
    ])
  })

  it('reports what it can when the reference is missing, instead of nothing at all', () => {
    // The reference registers as "anything", as it does on the server — so the
    // slot is unchecked and the rest of the body is not lost with it.
    expect(schemaProblems(PAGE, { title: 5, cta: { label: 1 } })).toEqual([
      { path: 'content.title', message: 'Must be a string.' },
    ])
  })

  it('registers a reference that is not a schema as anything, rather than throwing', () => {
    expect(schemaProblems(PAGE, { title: 5, cta: { label: 1 } }, { cta: 'not a schema' })).toEqual([
      { path: 'content.title', message: 'Must be a string.' },
    ])
  })

  it('terminates on a cycle', () => {
    const a = { type: 'object', properties: { next: { $ref: 'b' }, n: { type: 'number' } } }
    const b = { type: 'object', properties: { back: { $ref: 'a' } } }
    // Both rows, in the order the schema names its properties.
    expect(schemaProblems(a, { n: 'no', next: { back: { n: 'no' } } }, { a, b })).toEqual([
      { path: 'content.next.back.n', message: 'Must be a number.' },
      { path: 'content.n', message: 'Must be a number.' },
    ])
  })

  it('leaves the schema it was handed untouched', () => {
    const schema = { type: 'object', properties: { cta: { $ref: 'cta' } } }
    const before = JSON.stringify(schema)
    schemaProblems(schema, { cta: { label: 1 } }, { cta: CTA })
    // The library writes its resolved references into the object it is given,
    // and the object here comes out of the query cache.
    expect(JSON.stringify(schema)).toBe(before)
  })
})

describe('the schemas a schema names', () => {
  it('finds them wherever a subschema can sit', () => {
    expect(
      bareRefNames({
        type: 'object',
        properties: { cta: { $ref: 'cta' }, rows: { type: 'array', items: { $ref: 'row' } } },
        allOf: [{ $ref: 'base' }],
        $defs: { inner: { $ref: 'icon' } },
      }),
    ).toEqual(['cta', 'row', 'base', 'icon'])
  })

  it('names each one once', () => {
    expect(bareRefNames({ properties: { a: { $ref: 'cta' }, b: { $ref: 'cta' } } })).toEqual([
      'cta',
    ])
  })

  it('ignores a pointer, a URL and a reference quoted as data', () => {
    expect(
      bareRefNames({
        properties: {
          a: { $ref: '#/$defs/x' },
          b: { $ref: 'https://example.com/s.json' },
          c: { type: 'object', 'x-quillet': { ref: '*' }, default: { $ref: 'landing/hero' } },
        },
      }),
    ).toEqual([])
  })

  it('reads a property called $ref as a property', () => {
    expect(bareRefNames({ properties: { $ref: { type: 'string' } } })).toEqual([])
  })

  it('says nothing about something that is not a schema', () => {
    expect(bareRefNames(null)).toEqual([])
    expect(bareRefNames('hero')).toEqual([])
  })
})

/**
 * §4.2: the API adds `properties._component: { const: '<own name>' }` to every
 * schema it compiles, so a block body carrying the name validates and a
 * `oneOf` over components is decidable. The stored body does not have the
 * property, so a browser compiling the raw one refused every block the form
 * writes — two verdicts about one document, and the wrong one arriving first.
 */
describe('_component on a compiled component', () => {
  const hero = {
    type: 'object',
    properties: { headline: { type: 'string' } },
    required: ['headline'],
    additionalProperties: false,
  }
  const cta = {
    type: 'object',
    properties: { headline: { type: 'string' } },
    required: ['headline'],
    additionalProperties: false,
  }
  const page = {
    type: 'object',
    properties: {
      sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] } },
    },
    additionalProperties: false,
  }

  it('accepts a block that names the component it is being checked against', () => {
    expect(
      schemaProblems(page, { sections: [{ _component: 'hero', headline: 'Hi' }] }, { hero, cta }),
    ).toEqual([])
  })

  it('refuses a block naming a component the list does not allow', () => {
    expect(
      schemaProblems(page, { sections: [{ _component: 'nope', headline: 'Hi' }] }, { hero, cta }),
    ).not.toEqual([])
  })

  it('decides a oneOf between two components of the same shape', () => {
    // Without the discriminant both branches match and `oneOf` refuses the
    // body for matching more than one — a block nobody could ever write.
    expect(schemaProblems(page, { sections: [{ headline: 'Hi' }] }, { hero, cta })).not.toEqual([])
    expect(
      schemaProblems(page, { sections: [{ _component: 'cta', headline: 'Hi' }] }, { hero, cta }),
    ).toEqual([])
  })

  it('leaves a closed component closed to everything else', () => {
    expect(
      schemaProblems(
        page,
        { sections: [{ _component: 'hero', headline: 'Hi', extra: 1 }] },
        { hero, cta },
      ),
    ).not.toEqual([])
  })
})

/**
 * The block list's `oneOf` says which branch a block is, and only that branch's
 * complaints belong to it.
 *
 * A half-filled Hero block used to draw, verbatim: "Unknown field `sections`.
 * Invalid value. Missing `label`. Missing `link`." — the *CTA* branch's fields
 * on a Hero block, plus a sentence saying the field being filled in does not
 * exist. It stayed until the block was valid, which is the whole time somebody
 * is filling one in.
 */
describe('a block’s problems are its own branch’s', () => {
  const hero = {
    type: 'object',
    properties: { headline: { type: 'string' }, sections: { type: 'string' } },
    required: ['headline'],
    additionalProperties: false,
  }
  const cta = {
    type: 'object',
    properties: { label: { type: 'string' }, link: { type: 'string' } },
    required: ['label', 'link'],
    additionalProperties: false,
  }
  const page = {
    type: 'object',
    properties: {
      blocks: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] } },
    },
    additionalProperties: false,
  }

  it('says nothing about the fields of a component the block is not', () => {
    const problems = schemaProblems(
      page,
      { blocks: [{ _component: 'hero', sections: 'x' }] },
      {
        hero,
        cta,
      },
    )
    const said = problems.map((problem) => problem.message)

    // Hero requires `headline` and the block has not got one: that is the
    // whole of what is wrong with it.
    expect(said).toEqual(['Missing `headline`.'])
    expect(said.join(' ')).not.toContain('label')
    expect(said.join(' ')).not.toContain('link')
    expect(said.join(' ')).not.toContain('Unknown field')
  })

  it('still refuses a block naming a component the list does not allow', () => {
    expect(
      schemaProblems(page, { blocks: [{ _component: 'nope', headline: 'Hi' }] }, { hero, cta }),
    ).not.toEqual([])
  })
})

/**
 * The validator this dashboard runs in the browser reports
 * `additionalProperties` over a property that has *already* failed its own
 * subschema, so any wrong value inside a closed component used to draw
 * "Unknown field `x`." beside the box somebody was typing in — the editor
 * telling them the field they are filling in does not exist. ajv, which is
 * what the API answers with, says no such thing, and the two are supposed to
 * read the same sentence.
 */
describe('a declared field is never reported as unknown', () => {
  const closed = {
    type: 'object',
    properties: { title: { type: 'string' }, count: { type: 'number' } },
    additionalProperties: false,
  }

  it('says what is wrong with the value and not that the field does not exist', () => {
    expect(schemaProblems(closed, { title: 7 })).toEqual([
      { path: 'content.title', message: 'Must be a string.' },
    ])
  })

  it('still says so about a field the schema really does not have', () => {
    expect(schemaProblems(closed, { title: 'Hi', nope: 1 })).toEqual([
      { path: 'content.nope', message: 'Unknown field `nope`.' },
    ])
  })
})
