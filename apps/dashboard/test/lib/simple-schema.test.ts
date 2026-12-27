import { describe, expect, it } from 'vitest'
import {
  analyseSchema,
  REASONS,
  unsupportedKeyword,
  type FieldSpec,
} from '@/lib/schema-form/simple-schema'

/** A root object around one property, which is what every row below varies. */
function withProperty(property: unknown, required = false) {
  return {
    type: 'object',
    properties: { it: property },
    ...(required ? { required: ['it'] } : {}),
  }
}

/** The fields of a schema the analysis accepted; it fails loudly if it did not. */
function fieldsOf(schema: unknown, refs: Record<string, unknown> = {}): FieldSpec[] {
  const analysis = analyseSchema(schema, refs)
  if (analysis.simple !== true) throw new Error('expected a simple schema')
  return analysis.fields
}

/** The one field of a single-property schema. */
function fieldOf(property: unknown, required = false): FieldSpec {
  return fieldsOf(withProperty(property, required))[0]
}

/** Why the analysis refused, or `null` if it did not refuse at all. */
function reasonFor(schema: unknown, refs: Record<string, unknown> = {}): string | null {
  const analysis = analyseSchema(schema, refs)
  return analysis.simple === false ? analysis.reason : null
}

describe('the kinds a form can edit', () => {
  it('takes a string, with everything the control needs to draw itself', () => {
    expect(fieldOf({ type: 'string', minLength: 2, maxLength: 8, format: 'email' }, true)).toEqual({
      kind: 'string',
      name: 'it',
      label: 'it',
      required: true,
      // Whether the field is translated per locale or shared from the default
      // one (§5). Asserted rather than dropped from the comparison: `toEqual`
      // would pass on a field that carried nothing, and a field with no opinion
      // is a field that is translated.
      translatable: true,
      minLength: 2,
      maxLength: 8,
      format: 'email',
    })
  })

  it('takes a string with an enum, which is a closed list rather than a box', () => {
    expect(fieldOf({ type: 'string', enum: ['a', 'b'] })).toMatchObject({
      kind: 'string',
      enum: ['a', 'b'],
    })
  })

  it('carries the widget a schema asked for', () => {
    expect(fieldOf({ type: 'string', 'x-quillet': { widget: 'textarea' } })).toMatchObject({
      widget: 'textarea',
    })
    expect(fieldOf({ type: 'string', 'x-quillet': { widget: 'markdown' } })).toMatchObject({
      widget: 'markdown',
    })
  })

  it('tells a number from an integer, and keeps the bounds', () => {
    expect(fieldOf({ type: 'number', minimum: 1, maximum: 9 })).toMatchObject({
      kind: 'number',
      integer: false,
      minimum: 1,
      maximum: 9,
    })
    expect(fieldOf({ type: 'integer' })).toMatchObject({ kind: 'number', integer: true })
  })

  it('takes a boolean', () => {
    expect(fieldOf({ type: 'boolean' })).toMatchObject({ kind: 'boolean' })
  })

  it('takes an array of any of the three primitives', () => {
    expect(fieldOf({ type: 'array', items: { type: 'string' } })).toMatchObject({
      kind: 'array',
      items: { kind: 'string' },
    })
    expect(fieldOf({ type: 'array', items: { type: 'integer' } })).toMatchObject({
      items: { kind: 'number', integer: true },
    })
    expect(fieldOf({ type: 'array', items: { type: 'boolean' } })).toMatchObject({
      items: { kind: 'boolean' },
    })
  })

  it('takes an object one level deep, as its own fields', () => {
    const field = fieldOf({
      type: 'object',
      properties: { title: { type: 'string' }, count: { type: 'integer' } },
      required: ['title'],
    })
    // `group` rather than `object`: an inline object and an embedded component
    // are both "an object" and are drawn differently, so the kinds are named
    // after what they are rather than after their JSON Schema type.
    expect(field).toMatchObject({ kind: 'group' })
    expect(field.kind === 'group' && field.fields).toMatchObject([
      { kind: 'string', name: 'title', required: true },
      { kind: 'number', name: 'count', required: false },
    ])
  })

  it('takes a reference, by the schema it points at', () => {
    expect(fieldOf({ type: 'object', 'x-quillet': { ref: 'hero' } })).toMatchObject({
      kind: 'ref',
      target: 'hero',
    })
    expect(fieldOf({ type: 'object', 'x-quillet': { ref: '*' } })).toMatchObject({
      kind: 'ref',
      target: '*',
    })
  })

  it('takes an image or a file property, with the bounds the schema set', () => {
    expect(
      fieldOf({
        type: 'object',
        'x-quillet': {
          widget: 'image',
          accept: ['image/png', 'image/svg+xml'],
          maxBytes: 10485760,
        },
      }),
    ).toEqual({
      kind: 'asset',
      name: 'it',
      label: 'it',
      required: false,
      translatable: true,
      media: 'image',
      accept: ['image/png', 'image/svg+xml'],
      maxBytes: 10485760,
    })
    expect(fieldOf({ type: 'object', 'x-quillet': { widget: 'file' } })).toMatchObject({
      kind: 'asset',
      media: 'file',
      accept: undefined,
      maxBytes: undefined,
    })
  })

  it('takes the third file widget the API ships, so one property cannot take the form away', () => {
    // `FILE_WIDGETS` in the API is `image`, `video`, `file`. A `video` the
    // form did not know fell past the asset branch into the object branch and
    // threw `NotSimple` for the WHOLE schema: one property nobody had filled
    // in yet disabled the Form tab and took every unrelated field with it.
    expect(
      fieldOf({
        type: 'object',
        'x-quillet': { widget: 'video', accept: ['video/mp4'], maxBytes: 52428800 },
      }),
    ).toEqual({
      kind: 'asset',
      name: 'it',
      label: 'it',
      required: false,
      translatable: true,
      media: 'video',
      accept: ['video/mp4'],
      maxBytes: 52428800,
    })
    // And the schema around it stays simple, which is the half that mattered.
    const analysis = analyseSchema({
      type: 'object',
      properties: {
        title: { type: 'string' },
        clip: { type: 'object', 'x-quillet': { widget: 'video' } },
      },
    })
    expect(analysis.simple).toBe(true)
    expect(analysis.simple === true && analysis.fields.map((field) => field.kind)).toEqual([
      'string',
      'asset',
    ])
  })

  it('refuses a video widget on anything but an object, as the API does', () => {
    expect(reasonFor(withProperty({ type: 'string', 'x-quillet': { widget: 'video' } }))).toBe(
      REASONS.unsupported,
    )
    expect(
      reasonFor(withProperty({ type: 'object', 'x-quillet': { ref: 'hero', widget: 'video' } })),
    ).toBe(REASONS.unsupported)
  })

  it('lets an image sit inside a one-level object', () => {
    const field = fieldOf({
      type: 'object',
      properties: { cover: { type: 'object', 'x-quillet': { widget: 'image' } } },
    })
    expect(field.kind === 'group' && field.fields).toMatchObject([
      { kind: 'asset', media: 'image' },
    ])
  })

  it('lets a reference sit inside a one-level object', () => {
    const field = fieldOf({
      type: 'object',
      properties: { target: { type: 'object', 'x-quillet': { ref: '*' } } },
    })
    expect(field.kind === 'group' && field.fields).toMatchObject([{ kind: 'ref', target: '*' }])
  })

  it('reads a bare $ref as the component it names, with that component’s fields', () => {
    const field = fieldsOf(withProperty({ $ref: 'hero' }), {
      hero: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
    })[0]
    // Stronger than it was: the fields are still inlined, and the kind now also
    // carries *which* component supplied them — which is what tells an embedded
    // component apart from a group in the body it is drawn from (§4.1).
    expect(field).toMatchObject({ kind: 'component', component: 'hero' })
    expect(field.kind === 'component' && field.fields).toMatchObject([
      { kind: 'string', name: 'title', required: true },
    ])
  })

  it('takes a template with the placeholders it declares', () => {
    expect(
      fieldOf({
        type: 'string',
        default: 'Hi {{ name }}',
        'x-quillet': { widget: 'template', placeholders: ['name', 'user.city'] },
      }),
    ).toEqual({
      kind: 'template',
      name: 'it',
      label: 'it',
      required: false,
      translatable: true,
      placeholders: ['name', 'user.city'],
      default: 'Hi {{ name }}',
    })
    // None declared is a rule too: the text takes no placeholders.
    expect(fieldOf({ type: 'string', 'x-quillet': { widget: 'template' } })).toMatchObject({
      kind: 'template',
      placeholders: [],
    })
  })

  it('takes a template with the length bounds a text field takes', () => {
    expect(
      fieldOf({
        type: 'string',
        minLength: 1,
        maxLength: 160,
        'x-quillet': { widget: 'template', placeholders: ['name'] },
      }),
    ).toEqual({
      kind: 'template',
      name: 'it',
      label: 'it',
      required: false,
      translatable: true,
      placeholders: ['name'],
      minLength: 1,
      maxLength: 160,
    })
  })

  it('keeps a component holding a bounded template editable as a form', () => {
    // The API accepts the bounds on a template, so the widget must not cost
    // the whole component its form.
    expect(
      analyseSchema({
        type: 'object',
        properties: {
          title: { type: 'string' },
          greeting: {
            type: 'string',
            minLength: 1,
            maxLength: 160,
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          },
        },
        additionalProperties: false,
      }),
    ).toMatchObject({ simple: true, fields: [{ kind: 'string' }, { kind: 'template' }] })
  })

  it('takes a text field with a pattern, and leaves the pattern to the validator', () => {
    expect(fieldOf({ type: 'string', minLength: 1, pattern: '^[a-z-]+$' }, true)).toEqual({
      kind: 'string',
      name: 'it',
      label: 'it',
      required: true,
      translatable: true,
      minLength: 1,
    })
  })

  it('takes a template with a pattern', () => {
    expect(
      fieldOf({
        type: 'string',
        minLength: 1,
        pattern: '^Hi',
        'x-quillet': { widget: 'template', placeholders: ['name'] },
      }),
    ).toMatchObject({ kind: 'template', placeholders: ['name'], minLength: 1 })
  })

  it('keeps a component holding a text field with a pattern editable as a form', () => {
    expect(
      analyseSchema({
        type: 'object',
        properties: {
          slug: { type: 'string', minLength: 1, pattern: '^[a-z-]+$' },
          greeting: {
            type: 'string',
            pattern: '^Hi',
            'x-quillet': { widget: 'template', placeholders: ['name'] },
          },
        },
        additionalProperties: false,
      }),
    ).toMatchObject({ simple: true, fields: [{ kind: 'string' }, { kind: 'template' }] })
  })

  it('takes a plural with the placeholders each form holds', () => {
    expect(
      fieldOf({ type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } }, true),
    ).toEqual({
      kind: 'plural',
      name: 'it',
      label: 'it',
      required: true,
      translatable: true,
      placeholders: ['count'],
    })
  })

  it('takes a template and a plural inside a group', () => {
    const [group] = fieldsOf(
      withProperty({
        type: 'object',
        properties: {
          greeting: { type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } },
          items: { type: 'object', 'x-quillet': { widget: 'plural' } },
        },
      }),
    )
    expect(group.kind === 'group' && group.fields).toMatchObject([
      { kind: 'template', name: 'greeting' },
      { kind: 'plural', name: 'items', placeholders: [] },
    ])
  })

  it('refuses placeholders on a field that is neither, as the API does', () => {
    expect(reasonFor(withProperty({ type: 'string', 'x-quillet': { placeholders: ['a'] } }))).toBe(
      REASONS.extension('placeholders'),
    )
  })

  it('refuses a plural that describes its own forms, which the API refuses too', () => {
    expect(
      reasonFor(
        withProperty({
          type: 'object',
          properties: { one: { type: 'string' } },
          'x-quillet': { widget: 'plural' },
        }),
      ),
    ).toBe(unsupportedKeyword('properties'))
  })

  it('accepts a root that says nothing about additional properties, and one that closes them', () => {
    expect(reasonFor({ type: 'object', properties: {} })).toBeNull()
    expect(reasonFor({ type: 'object', properties: {}, additionalProperties: false })).toBeNull()
  })
})

describe('what a field is called, and what is said under it', () => {
  it('prefers the schema label, then the title, then the property name', () => {
    expect(
      fieldOf({ type: 'string', title: 'A title', 'x-quillet': { label: 'A label' } }),
    ).toMatchObject({
      label: 'A label',
    })
    expect(fieldOf({ type: 'string', title: 'A title' })).toMatchObject({ label: 'A title' })
    expect(fieldOf({ type: 'string' })).toMatchObject({ label: 'it' })
  })

  it('prefers the schema help, then the description, and otherwise says nothing', () => {
    expect(
      fieldOf({ type: 'string', description: 'Described', 'x-quillet': { help: 'Helped' } }),
    ).toMatchObject({ help: 'Helped' })
    expect(fieldOf({ type: 'string', description: 'Described' })).toMatchObject({
      help: 'Described',
    })
    expect(fieldOf({ type: 'string' }).help).toBeUndefined()
  })
})

describe('a schema whose closure has not arrived', () => {
  it('is not decided either way, because the answer is in a body still in flight', () => {
    // A name nobody has fetched yet, and a name whose fetch is still out — the
    // two shapes `useDocumentSchema` passes on its way to the whole closure.
    expect(analyseSchema(withProperty({ $ref: 'hero' }), {})).toEqual({ simple: null })
    expect(analyseSchema(withProperty({ $ref: 'hero' }), { hero: undefined })).toEqual({
      simple: null,
    })
  })

  it('is refused once the body has arrived and is not a schema a form can draw', () => {
    expect(reasonFor(withProperty({ $ref: 'hero' }), { hero: 'not a schema' })).toBe(
      REASONS.composed,
    )
  })
})

describe('the schemas a form cannot edit, and what it says about each', () => {
  it('refuses a root that is not an object with properties', () => {
    expect(reasonFor({ type: 'string' })).toBe(REASONS.root)
    expect(reasonFor({ type: 'object' })).toBe(REASONS.root)
    expect(reasonFor(null)).toBe(REASONS.root)
  })

  it('refuses an array of objects', () => {
    expect(reasonFor(withProperty({ type: 'array', items: { type: 'object' } }))).toBe(
      REASONS.arrayOfObjects,
    )
  })

  it('refuses an object inside an object', () => {
    expect(
      reasonFor(
        withProperty({
          type: 'object',
          properties: { inner: { type: 'object', properties: {} } },
        }),
      ),
    ).toBe(REASONS.deepObject)
  })

  it('refuses oneOf, anyOf and allOf', () => {
    for (const keyword of ['oneOf', 'anyOf', 'allOf']) {
      expect(reasonFor(withProperty({ [keyword]: [{ type: 'string' }] }))).toBe(REASONS.composition)
    }
  })

  it('refuses them at the root too, where a form would draw only half a document', () => {
    // `allOf` at the root is the ordinary way a schema adds properties and
    // conditional `required`: a form generated from `properties` alone would
    // quietly leave every field the other branch contributes off the screen.
    for (const keyword of ['oneOf', 'anyOf', 'allOf']) {
      expect(
        reasonFor({
          type: 'object',
          properties: { a: { type: 'string' } },
          [keyword]: [{ required: ['a'] }],
        }),
      ).toBe(REASONS.composition)
    }
  })

  it('refuses const and if/then at the root as well', () => {
    expect(reasonFor({ type: 'object', properties: {}, const: 1 })).toBe(REASONS.conditional)
    expect(reasonFor({ type: 'object', properties: {}, if: { required: ['a'] }, then: {} })).toBe(
      REASONS.conditional,
    )
  })

  it('refuses a group one level down that composes', () => {
    expect(
      reasonFor(
        withProperty({
          type: 'object',
          properties: { a: { type: 'string' } },
          allOf: [{ required: ['a'] }],
        }),
      ),
    ).toBe(REASONS.composition)
  })

  it('refuses a referenced schema that composes at its own root', () => {
    // More specific than it was, not less: the reason used to be flattened to
    // "made of another schema a form cannot draw", which named neither the
    // shape nor the fix. A component's fields are inlined, so its own trouble
    // is the reader's trouble and is reported in its own words.
    expect(
      reasonFor(withProperty({ $ref: 'hero' }), {
        hero: {
          type: 'object',
          properties: { title: { type: 'string' } },
          allOf: [{ required: ['title'] }],
        },
      }),
    ).toBe(REASONS.composition)
  })

  it('refuses an image widget on anything but an object, and an object that is both a ref and a file', () => {
    // A string cannot hold a file: the API refuses the same schema with the
    // reworded REF_NEEDS_OBJECT (design §8.2), and a text box drawn for one
    // would be a box whose every value the server then refuses.
    expect(reasonFor(withProperty({ type: 'string', 'x-quillet': { widget: 'image' } }))).toBe(
      REASONS.unsupported,
    )
    expect(reasonFor(withProperty({ type: 'string', 'x-quillet': { widget: 'file' } }))).toBe(
      REASONS.unsupported,
    )
    expect(
      reasonFor(withProperty({ type: 'object', 'x-quillet': { ref: 'hero', widget: 'image' } })),
    ).toBe(REASONS.unsupported)
  })

  it('refuses a keyword an image property has nowhere to put', () => {
    expect(
      reasonFor(withProperty({ type: 'object', 'x-quillet': { widget: 'image' }, minimum: 1 })),
    ).toBe(unsupportedKeyword('minimum'))
  })

  it('refuses a closed list on anything but a string, which no control here can hold', () => {
    expect(reasonFor(withProperty({ type: 'number', enum: [1, 2] }))).toBe(REASONS.unsupported)
    expect(reasonFor(withProperty({ type: 'integer', enum: [1, 2] }))).toBe(REASONS.unsupported)
    expect(reasonFor(withProperty({ type: 'boolean', enum: [true] }))).toBe(REASONS.unsupported)
    // And in a list, where the chips would be typed rather than chosen.
    expect(reasonFor(withProperty({ type: 'array', items: { type: 'number', enum: [1] } }))).toBe(
      REASONS.unsupported,
    )
  })

  it('refuses pattern properties and additional properties that are open', () => {
    expect(reasonFor({ type: 'object', properties: {}, patternProperties: { '^a': {} } })).toBe(
      REASONS.openProperties,
    )
    expect(reasonFor({ type: 'object', properties: {}, additionalProperties: true })).toBe(
      REASONS.openProperties,
    )
    expect(
      reasonFor({ type: 'object', properties: {}, additionalProperties: { type: 'string' } }),
    ).toBe(REASONS.openProperties)
  })

  it('refuses const and if/then', () => {
    expect(reasonFor(withProperty({ const: 'fixed' }))).toBe(REASONS.conditional)
    expect(reasonFor(withProperty({ if: { type: 'string' }, then: { minLength: 1 } }))).toBe(
      REASONS.conditional,
    )
  })

  it('refuses a $ref that is a pointer rather than a component’s name', () => {
    // Not something Quillet fetches at all: one schema names another, and a
    // `#/$defs/…` is already in the body.
    expect(reasonFor(withProperty({ $ref: '#/$defs/thing' }))).toBe(REASONS.composed)
  })

  it('takes a component that holds a group, which is what embedding is for', () => {
    // It used to be `composed`: a referenced schema had to be one flat level,
    // because a reference was inlined into the one level a form had room for.
    // A component is now a field of its own and may hold anything a root may,
    // to the depth of §4.3 — so this is a schema the API accepts and the form
    // now draws rather than refusing with a sentence about composition.
    expect(
      analyseSchema(withProperty({ $ref: 'hero' }), {
        hero: { type: 'object', properties: { inner: { type: 'object', properties: {} } } },
      }).simple,
    ).toBe(true)
  })

  it('refuses a bare $ref below the one level a form has room for', () => {
    expect(
      reasonFor(withProperty({ type: 'object', properties: { inner: { $ref: 'hero' } } }), {
        hero: { type: 'object', properties: { title: { type: 'string' } } },
      }),
    ).toBe(REASONS.composed)
  })

  it('refuses anything else with one sentence rather than none', () => {
    expect(reasonFor(withProperty({ type: 'null' }))).toBe(REASONS.unsupported)
    expect(reasonFor(withProperty({}))).toBe(REASONS.unsupported)
    expect(reasonFor(withProperty({ type: 'array' }))).toBe(REASONS.unsupported)
    expect(reasonFor(withProperty({ type: 'string', enum: [1, 2] }))).toBe(REASONS.unsupported)
  })
})

/**
 * The rule is closed, which is a claim about every keyword rather than about the
 * ones somebody thought of: a schema is simple only if every keyword in it is on
 * the list, so a keyword added to JSON Schema — or to somebody's schema —
 * refuses by default rather than drawing a form that cannot express it.
 *
 * One row per keyword the walk used to let through, plus the bounds that are
 * allowed on one kind and not on another.
 */
describe('the keywords that close the rule', () => {
  const refused: [string, unknown][] = [
    ['not', { type: 'object', properties: {}, not: { type: 'string' } }],
    ['dependentSchemas', { type: 'object', properties: {}, dependentSchemas: { a: {} } }],
    ['dependentRequired', { type: 'object', properties: {}, dependentRequired: { a: ['b'] } }],
    ['propertyNames', { type: 'object', properties: {}, propertyNames: { pattern: '^a' } }],
    ['unevaluatedProperties', { type: 'object', properties: {}, unevaluatedProperties: false }],
    ['minProperties', { type: 'object', properties: {}, minProperties: 1 }],
    ['maxProperties', { type: 'object', properties: {}, maxProperties: 3 }],
    ['$defs', { type: 'object', properties: {}, $defs: { a: { type: 'string' } } }],
    ['$id', { type: 'object', properties: {}, $id: 'https://example.com/hero' }],
  ]

  it.each(refused)('refuses %s at the root', (keyword, schema) => {
    expect(reasonFor(schema)).toBe(unsupportedKeyword(keyword))
  })

  const refusedFields: [string, unknown][] = [
    ['not', { type: 'string', not: { const: 'a' } }],
    ['unevaluatedProperties', { type: 'object', properties: {}, unevaluatedProperties: false }],
    ['propertyNames', { type: 'object', properties: {}, propertyNames: {} }],
    [
      'pattern on rich text',
      { type: 'string', pattern: '^a', 'x-quillet': { widget: 'richtext' } },
    ],
    [
      'pattern on code',
      { type: 'string', pattern: '^a', 'x-quillet': { widget: 'code', language: 'json' } },
    ],
    ['pattern on a list item', { type: 'array', items: { type: 'string', pattern: '^a' } }],
    ['minimum on a string', { type: 'string', minimum: 1 }],
    ['minLength on a number', { type: 'number', minLength: 1 }],
    ['contains on an array', { type: 'array', items: { type: 'string' }, contains: {} }],
    ['prefixItems on an array', { type: 'array', items: { type: 'string' }, prefixItems: [] }],
    ['format on a number', { type: 'number', format: 'int64' }],
  ]

  it.each(refusedFields)('refuses %s on a property', (_name, property) => {
    expect(reasonFor(withProperty(property))).toMatch(/are not editable as a form yet\.$/)
  })

  it('refuses then and else, with or without the if they belong to', () => {
    expect(reasonFor({ type: 'object', properties: {}, then: { type: 'object' } })).toBe(
      REASONS.conditional,
    )
    expect(reasonFor({ type: 'object', properties: {}, else: { type: 'object' } })).toBe(
      REASONS.conditional,
    )
  })

  it('names the keyword it tripped over, so the sentence is actionable', () => {
    expect(unsupportedKeyword('not')).toBe('Schemas using not are not editable as a form yet.')
  })

  const allowed: [string, unknown][] = [
    ['$schema', { $schema: 'https://json-schema.org/draft/2020-12/schema' }],
    ['$comment', { $comment: 'why this exists' }],
    ['title', { title: 'A hero' }],
    ['description', { description: 'What it holds' }],
    ['default', { default: {} }],
    ['examples', { examples: [{}] }],
    ['deprecated', { deprecated: true }],
    ['readOnly', { readOnly: false }],
    ['writeOnly', { writeOnly: false }],
  ]

  it.each(allowed)('still takes a root carrying %s', (_name, extra) => {
    expect(
      analyseSchema({
        type: 'object',
        properties: { it: { type: 'string' } },
        ...(extra as object),
      }).simple,
    ).toBe(true)
  })

  it('takes the bounds each kind is allowed', () => {
    expect(
      analyseSchema(
        withProperty({
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 3,
          uniqueItems: true,
        }),
      ).simple,
    ).toBe(true)
    expect(analyseSchema(withProperty({ type: 'integer', minimum: 1, maximum: 3 })).simple).toBe(
      true,
    )
    expect(
      analyseSchema(withProperty({ type: 'object', 'x-quillet': { ref: 'hero' }, title: 'Hero' }))
        .simple,
    ).toBe(true)
  })
})

describe('x-quillet.role', () => {
  it('is carried onto the field it is written on', () => {
    const result = analyseSchema({
      type: 'object',
      properties: {
        headline: { type: 'string', 'x-quillet': { role: 'heading' } },
        blurb: { type: 'string' },
      },
    })
    expect(result.simple).toBe(true)
    if (!result.simple) return
    expect(result.fields.map((field) => [field.name, field.role])).toEqual([
      ['headline', 'heading'],
      ['blurb', undefined],
    ])
  })

  it('does not make a schema unbuildable', () => {
    // The whole point of this task: an unknown `x-quillet` key refuses the
    // form, so a role the analysis has not been taught costs a component its
    // Form view without ever saying the word "role".
    expect(
      analyseSchema({
        type: 'object',
        'x-quillet': { page: true },
        properties: {
          seo: {
            type: 'object',
            properties: { title: { type: 'string' } },
            'x-quillet': { role: 'seo' },
          },
        },
      }).simple,
    ).toBe(true)
  })

  it('ignores a role that is not one of the eight', () => {
    // Dropped rather than refused: the API is the gate, and a dashboard that
    // refused a form over a hint would be a second, stricter opinion about a
    // body the server accepted.
    const result = analyseSchema({
      type: 'object',
      properties: { headline: { type: 'string', 'x-quillet': { role: 'title' } } },
    })
    expect(result.simple).toBe(true)
    if (!result.simple) return
    expect(result.fields[0].role).toBeUndefined()
  })
})
