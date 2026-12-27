import { describe, expect, it } from 'vitest'
import { diffSchemas } from '@/lib/schema-diff'

/** A component with the given properties, in the given order. */
const component = (properties: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  type: 'object',
  title: 'Hero',
  properties,
  additionalProperties: false,
  'x-quillet': { order: Object.keys(properties) },
  ...over,
})

function textsOf(older: unknown, newer: unknown): string[] {
  const result = diffSchemas(older, newer)
  if (!result.describable) throw new Error('not describable')
  return result.rows.map((row) => row.text)
}

/** Both ends of a same-type change, and the one sentence it should read as. */
type Shape = [Record<string, unknown>, Record<string, unknown>, string]

describe('what changed between two versions of a component', () => {
  it('reports a property only the newer one has, with its type', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' } }),
        component({
          headline: { type: 'string' },
          cta: { $ref: 'cta' },
        }),
      ),
    ).toEqual(['Added `cta` (Component: cta)'])
  })

  it('names what an added field points at, where that is all it is', () => {
    expect(
      textsOf(
        component({}),
        component({
          sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] } },
          related: { type: 'object', 'x-quillet': { ref: '*' } },
        }),
      ),
    ).toEqual([
      'Added `sections` (Block list: hero, cta)',
      'Added `related` (Reference: any component)',
    ])
  })

  it('reports a property only the older one has', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' }, subtitle: { type: 'string' } }),
        component({ headline: { type: 'string' } }),
      ),
    ).toEqual(['Removed `subtitle`'])
  })

  it.each<Shape>([
    [
      { blurb: { type: 'string' } },
      { blurb: { type: 'string', 'x-quillet': { widget: 'textarea' } } },
      'Changed `blurb`: Text → Long text',
    ],
    [
      { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] } } },
      { sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'faq' }] } } },
      'Changed `sections`: blocks + faq',
    ],
    [
      { cta: { $ref: 'cta' } },
      { cta: { $ref: 'button' } },
      'Changed `cta`: Component cta → button',
    ],
    [
      { snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'json' } } },
      { snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'yaml' } } },
      'Changed `snippet`: language json → yaml',
    ],
    [
      { when: { type: 'string', format: 'date' } },
      { when: { type: 'string', format: 'date-time' } },
      'Changed `when`: Date → Date and time',
    ],
    [
      { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
      { related: { type: 'object', 'x-quillet': { ref: '*' } } },
      'Changed `related`: Reference hero → any component',
    ],
    [
      { tags: { type: 'array', items: { type: 'string' } } },
      { tags: { type: 'array', items: { type: 'number' } } },
      'Changed `tags`: items string → number',
    ],
  ])('reports a changed shape', (older, newer, text) => {
    expect(textsOf(component(older), component(newer))).toEqual([text])
  })

  it('reports required and translatable toggling', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' } }),
        component(
          { headline: { type: 'string', 'x-quillet': { translatable: false } } },
          { required: ['headline'] },
        ),
      ),
    ).toEqual(['Changed `headline`: now required · no longer translatable'])
  })

  it('reports a list’s default, which it used to be blind to', () => {
    // The comparison runs over the parsed model, so while the parser dropped a
    // list's `default` this read as "nothing changed" — the one screen that
    // could have shown somebody their default was being deleted.
    expect(
      textsOf(
        component({ tags: { type: 'array', items: { type: 'string' }, default: ['a'] } }),
        component({ tags: { type: 'array', items: { type: 'string' }, default: ['z'] } }),
      ),
    ).toEqual(['Changed `tags`: default ["a"] → ["z"]'])
    expect(
      textsOf(
        component({ tags: { type: 'array', items: { type: 'string' } } }),
        component({ tags: { type: 'array', items: { type: 'string' }, default: ['a', 'b'] } }),
      ),
    ).toEqual(['Changed `tags`: default "" → ["a","b"]'])
  })

  it('reports a constraint and a default', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string', maxLength: 80 } }),
        component({ headline: { type: 'string', maxLength: 120, default: 'Hello' } }),
      ),
    ).toEqual(['Changed `headline`: max length 80 → 120 · default "" → "Hello"'])
  })

  it('reports a label and a help change', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string', 'x-quillet': { label: 'Title' } } }),
        component({
          headline: { type: 'string', 'x-quillet': { label: 'Headline', help: 'Six words.' } },
        }),
      ),
    ).toEqual(['Changed `headline`: label "Title" → "Headline" · help "" → "Six words."'])
  })

  it('reports options added and removed', () => {
    expect(
      textsOf(
        component({ size: { type: 'string', enum: ['xs', 's', 'm'] } }),
        component({ size: { type: 'string', enum: ['s', 'm', 'xl'] } }),
      ),
    ).toEqual(['Changed `size`: options + `xl`, − `xs`'])
  })

  it('reports placeholders added and removed', () => {
    const template = (placeholders: string[]) => ({
      type: 'string',
      'x-quillet': { widget: 'template', placeholders },
    })
    expect(
      textsOf(
        component({ greeting: template(['name']) }),
        component({ greeting: template(['count']) }),
      ),
    ).toEqual(['Changed `greeting`: placeholders + {{ count }}, − {{ name }}'])
  })

  it('reports a reorder on its own', () => {
    const properties = {
      headline: { type: 'string' },
      blurb: { type: 'string' },
      cta: { type: 'string' },
    }
    expect(
      textsOf(component(properties), {
        ...component(properties),
        'x-quillet': { order: ['headline', 'cta', 'blurb'] },
      }),
    ).toEqual(['Reordered: cta moved from 3 to 2'])
  })

  it('says nothing about the order when a field was added or removed', () => {
    // Every insertion shifts everything after it, and reporting those shifts
    // would bury the one fact somebody needs in a page of arithmetic.
    expect(
      textsOf(
        component({ headline: { type: 'string' }, cta: { type: 'string' } }),
        component({
          blurb: { type: 'string' },
          headline: { type: 'string' },
          cta: { type: 'string' },
        }),
      ),
    ).toEqual(['Added `blurb` (Text)'])
  })

  it('reads a field that only changed its name as a rename', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string', 'x-quillet': { label: 'Title' } } }),
        component({ title: { type: 'string', 'x-quillet': { label: 'Title' } } }),
      ),
    ).toEqual(['Renamed `headline` to `title`'])
  })

  it('still reads a rename with an edit in it as a removal and an addition', () => {
    // The honest answer where nothing links the two: a field that changed its
    // name *and* its type could as easily be one field gone and another added,
    // and claiming otherwise would put words in somebody's mouth.
    expect(
      textsOf(
        component({ headline: { type: 'string' } }),
        component({ title: { type: 'number' } }),
      ),
    ).toEqual(['Added `title` (Number)', 'Removed `headline`'])
  })

  it('indents a group’s own fields under the group', () => {
    const result = diffSchemas(
      component({
        address: {
          type: 'object',
          properties: { city: { type: 'string' } },
          'x-quillet': { order: ['city'] },
        },
      }),
      component({
        address: {
          type: 'object',
          properties: { city: { type: 'string' }, street: { type: 'string' } },
          'x-quillet': { order: ['city', 'street'] },
        },
      }),
    )
    expect(result).toMatchObject({
      describable: true,
      rows: [{ text: 'Changed `address`', rows: [{ text: 'Added `street` (Text)' }] }],
    })
  })

  it('reports the component’s own settings', () => {
    expect(
      textsOf(
        component({}, { title: 'Hero' }),
        component({}, { title: 'Hero block', 'x-quillet': { order: [], singleton: true } }),
      ),
    ).toEqual(['Settings: title "Hero" → "Hero block" · now a singleton'])
  })

  it('says nothing changed when nothing did', () => {
    const one = component({ headline: { type: 'string' } })
    expect(textsOf(one, structuredClone(one))).toEqual([])
  })

  it('refuses to describe a body that is not a builder component', () => {
    expect(
      diffSchemas(component({}), { type: 'object', properties: { a: { oneOf: [] } } }),
    ).toEqual({ describable: false })
  })

  it('describes a hundred fields in the time a disclosure has', () => {
    // The sheet re-derives a diff every time a row is opened, and §3.3 allows
    // a hundred fields — so the pairing and the ordering are over the *names*
    // rather than over every pair of fields, and the one part that is not
    // (the longest common run, for the reorder) is bounded by the same
    // hundred. This is the worst case that bound has: nothing but moves.
    const names = Array.from({ length: 100 }, (_, at) => `f${at + 1}`)
    const reversed = [...names].reverse()
    const properties = Object.fromEntries(names.map((name) => [name, { type: 'string' }]))
    const older = component(properties)
    const newer = component(
      Object.fromEntries(reversed.map((name) => [name, { type: 'string' }])),
      { 'x-quillet': { order: reversed } },
    )

    const started = performance.now()
    for (let run = 0; run < 20; run++) diffSchemas(older, newer)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

/**
 * A rename is claimed from an exact match of the whole shape and never guessed
 * from a similarity — and two fields of one shape are a similarity. Pairing by
 * position in the new list used to report whichever appeared first as the
 * rename and the other as an addition, which is a claim about what somebody
 * did, made by sort order.
 */
describe('a rename nothing can be sure of', () => {
  it('reads as a removal and an addition when two fields share the shape', () => {
    const rows = textsOf(
      component({ headline: { type: 'string' } }),
      component({ heading: { type: 'string' }, strapline: { type: 'string' } }),
    )
    expect(rows).toEqual(expect.arrayContaining(['Removed `headline`', 'Added `heading` (Text)']))
    expect(rows.join(' ')).not.toContain('Renamed')
  })

  it('still reads as a rename when only one field could be it', () => {
    expect(
      textsOf(
        component({ headline: { type: 'string' } }),
        component({ heading: { type: 'string' }, count: { type: 'number' } }),
      ),
    ).toEqual(expect.arrayContaining(['Renamed `headline` to `heading`']))
  })
})
