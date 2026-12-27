import { describe, expect, it } from 'vitest'
import { analyseSchema } from '@/lib/schema-form/simple-schema'
import {
  BUILDER_TYPES,
  emitSchema,
  nameProblem,
  newComponent,
  newField,
  parseSchema,
  type BuilderComponent,
  type BuilderField,
  type BuilderType,
} from '@/lib/schema-builder'

/** A component with one field of the given type, everything else default. */
function oneField(type: BuilderType, over: Partial<BuilderField> = {}): BuilderComponent {
  return {
    title: 'Hero',
    description: '',
    preview: '',
    singleton: false,
    page: false,
    fields: [{ ...newField(), id: 'f1', name: 'headline', type, ...over }],
  }
}

describe('what the builder emits', () => {
  it('writes the root of §3.5 and nothing else', () => {
    expect(
      emitSchema({
        title: 'Hero',
        description: 'The block at the top of a landing page.',
        preview: 'headline',
        singleton: false,
        page: false,
        fields: [
          { ...newField(), id: 'f1', name: 'headline', type: 'text', required: true },
          { ...newField(), id: 'f2', name: 'blurb', type: 'longtext' },
        ],
      }),
    ).toEqual({
      type: 'object',
      title: 'Hero',
      description: 'The block at the top of a landing page.',
      properties: {
        headline: { type: 'string' },
        blurb: { type: 'string', 'x-quillet': { widget: 'textarea' } },
      },
      required: ['headline'],
      additionalProperties: false,
      'x-quillet': { preview: 'headline', order: ['headline', 'blurb'] },
    })
  })

  it('omits description, required, preview and singleton when empty, and names the order', () => {
    expect(emitSchema(oneField('text'))).toEqual({
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline'] },
    })
  })

  it('leaves the order out of a component with no fields, and the keyword with it', () => {
    // The API refuses an empty `order` outright — "List at least one field."
    // in `apps/api/src/schemas/x-quillet.ts` — so the empty component New
    // component writes has to say nothing rather than say nothing in an array.
    expect(emitSchema(newComponent())).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false,
    })
  })

  it.each([
    ['text', { type: 'string' }],
    ['longtext', { type: 'string', 'x-quillet': { widget: 'textarea' } }],
    ['markdown', { type: 'string', 'x-quillet': { widget: 'markdown' } }],
    ['richtext', { type: 'string', 'x-quillet': { widget: 'richtext' } }],
    ['boolean', { type: 'boolean' }],
    ['date', { type: 'string', format: 'date' }],
    ['datetime', { type: 'string', format: 'date-time' }],
    ['url', { type: 'string', format: 'uri' }],
    ['email', { type: 'string', format: 'email' }],
    ['link', { type: 'object', 'x-quillet': { widget: 'link' } }],
  ] as const)('emits %s as its one shape', (type, property) => {
    expect(emitSchema(oneField(type)).properties).toEqual({ headline: property })
  })

  it('emits code with its language', () => {
    expect(emitSchema(oneField('code', { language: 'sql' })).properties).toEqual({
      headline: { type: 'string', 'x-quillet': { widget: 'code', language: 'sql' } },
    })
  })

  it('emits a template with its placeholders, and none where it declares none', () => {
    expect(
      emitSchema(oneField('template', { placeholders: ['name', 'user.city'] })).properties,
    ).toEqual({
      headline: {
        type: 'string',
        'x-quillet': { widget: 'template', placeholders: ['name', 'user.city'] },
      },
    })
    expect(emitSchema(oneField('template')).properties).toEqual({
      headline: { type: 'string', 'x-quillet': { widget: 'template' } },
    })
  })

  it('emits a plural as an object the widget shapes, with no default', () => {
    expect(
      emitSchema(oneField('plural', { placeholders: ['count'], default: 'stale' })).properties,
    ).toEqual({
      headline: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
    })
  })

  it('names the two new types as the select offers them', () => {
    expect(BUILDER_TYPES.filter((entry) => ['template', 'plural'].includes(entry.value))).toEqual([
      { value: 'template', label: 'Text with placeholders', group: 'Text' },
      { value: 'plural', label: 'Plural text', group: 'Text' },
    ])
  })

  it('emits a select as an enum', () => {
    expect(emitSchema(oneField('select', { options: ['s', 'm', 'l'] })).properties).toEqual({
      headline: { type: 'string', enum: ['s', 'm', 'l'] },
    })
  })

  it('emits the three media widgets with their bounds', () => {
    expect(
      emitSchema(oneField('image', { accept: ['image/*'], maxBytes: 10_485_760 })).properties,
    ).toEqual({
      headline: {
        type: 'object',
        'x-quillet': { widget: 'image', accept: ['image/*'], maxBytes: 10_485_760 },
      },
    })
  })

  it('emits a reference target, and the wildcard for any component', () => {
    expect(emitSchema(oneField('reference', { target: '*' })).properties).toEqual({
      headline: { type: 'object', 'x-quillet': { ref: '*' } },
    })
  })

  it('emits a list of one primitive kind with its bounds', () => {
    expect(
      emitSchema(oneField('list', { itemKind: 'number', minItems: 1, uniqueItems: true }))
        .properties,
    ).toEqual({
      headline: { type: 'array', items: { type: 'number' }, minItems: 1, uniqueItems: true },
    })
  })

  it('emits a group with its own order and required', () => {
    const group = oneField('group', {
      name: 'address',
      fields: [
        { ...newField(), id: 'g1', name: 'street', type: 'text', required: true },
        { ...newField(), id: 'g2', name: 'city', type: 'text' },
      ],
    })
    expect(emitSchema(group).properties).toEqual({
      address: {
        type: 'object',
        properties: { street: { type: 'string' }, city: { type: 'string' } },
        required: ['street'],
        additionalProperties: false,
        'x-quillet': { order: ['street', 'city'] },
      },
    })
  })

  it('emits an embedded component as a bare $ref', () => {
    expect(emitSchema(oneField('component', { name: 'cta', target: 'cta' })).properties).toEqual({
      cta: { $ref: 'cta' },
    })
  })

  it('emits a block list as a oneOf of bare $refs', () => {
    expect(
      emitSchema(oneField('blocks', { name: 'sections', blocks: ['hero', 'cta'], maxItems: 20 }))
        .properties,
    ).toEqual({
      sections: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      },
    })
  })

  it('writes label, help and translatable into the one x-quillet object', () => {
    expect(
      emitSchema(
        oneField('code', {
          language: 'json',
          label: 'Config',
          help: 'One object.',
          translatable: false,
        }),
      ).properties,
    ).toEqual({
      headline: {
        type: 'string',
        'x-quillet': {
          label: 'Config',
          help: 'One object.',
          translatable: false,
          widget: 'code',
          language: 'json',
        },
      },
    })
  })

  it('writes them onto a block list too, which has an x-quillet like any other field', () => {
    // The one shape that had nowhere to put them would have made Label, Help
    // and Translatable inert on a block list: controls that accept a value and
    // throw it away on save.
    expect(
      emitSchema(oneField('blocks', { name: 'sections', blocks: ['hero'], label: 'Sections' }))
        .properties,
    ).toEqual({
      sections: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }] },
        'x-quillet': { label: 'Sections' },
      },
    })
  })

  it('emits a default the control typed', () => {
    expect(emitSchema(oneField('number', { default: 3 })).properties).toEqual({
      headline: { type: 'number', default: 3 },
    })
  })

  it('writes no default for a kind that cannot have one', () => {
    // The API refuses one — "This kind of field cannot have a default." — so a
    // value left behind by a type change must not be emitted under the new one.
    expect(emitSchema(oneField('image', { default: 'stale' })).properties).toEqual({
      headline: { type: 'object', 'x-quillet': { widget: 'image' } },
    })
  })

  it('puts required names in field order, not in key order', () => {
    const schema = emitSchema({
      title: 'Hero',
      description: '',
      preview: '',
      singleton: false,
      page: false,
      fields: [
        { ...newField(), id: 'f1', name: 'zebra', type: 'text', required: true },
        { ...newField(), id: 'f2', name: 'apple', type: 'text', required: true },
      ],
    })
    expect(schema.required).toEqual(['zebra', 'apple'])
  })

  it('emits a singleton', () => {
    expect(emitSchema({ ...oneField('text'), singleton: true })['x-quillet']).toEqual({
      order: ['headline'],
      singleton: true,
    })
  })

  // Task 4: a page component opened on the Builder tab and saved must stay
  // one — `x-quillet.page` has no control of its own, so `page` on
  // `BuilderComponent` exists only to carry it through `emit → parse → emit`
  // unchanged, the same way `singleton` already does.
  it('emits and reads back a page flag, unlike a plain component', () => {
    const once = emitSchema({ ...oneField('text'), page: true })
    expect(once['x-quillet']).toMatchObject({ page: true })

    const parsed = parseSchema(once)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.page).toBe(true)
    expect(emitSchema(parsed.component)).toEqual(once)

    expect(
      (emitSchema(oneField('text'))['x-quillet'] as Record<string, unknown>).page,
    ).toBeUndefined()
  })

  // `x-quillet.role` has to survive a builder save the same way `page`
  // does — the SEO group is defined by nothing but this keyword, so a builder
  // that dropped it on save would silently un-seo every page component it
  // touched.
  it('emits and reads back a field role, unlike a field with none', () => {
    const withRole = oneField('group', {
      role: 'seo',
      fields: [{ ...newField(), id: 'f2', name: 'title', type: 'text' }],
    })
    const once = emitSchema(withRole)
    expect((once.properties as Record<string, Record<string, unknown>>).headline).toMatchObject({
      'x-quillet': { role: 'seo' },
    })

    const parsed = parseSchema(once)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.fields[0].role).toBe('seo')
    expect(emitSchema(parsed.component)).toEqual(once)

    const plain = emitSchema(oneField('text'))
    expect(
      (plain.properties as Record<string, Record<string, unknown> | undefined>).headline?.[
        'x-quillet'
      ],
    ).toBeUndefined()
  })

  it('emits a schema the form rule can draw, for every type it offers', () => {
    // The claim §3.5 opens with: every emission is inside the v2 form rule, so
    // an instance of a builder component always opens as a form rather than in
    // the escape hatch.
    for (const { value } of BUILDER_TYPES) {
      const schema = emitSchema(
        oneField(value, {
          name: value === 'component' || value === 'blocks' ? 'slot' : 'headline',
          target: 'cta',
          blocks: ['hero'],
          options: ['a'],
        }),
      )
      const refs = {
        cta: { type: 'object', properties: { label: { type: 'string' } } },
        hero: { type: 'object', properties: { headline: { type: 'string' } } },
      }
      expect(analyseSchema(schema, refs), value).toMatchObject({ simple: true })
    }
  })
})

describe('reading a schema back', () => {
  it('round-trips every type: emit → parse → emit is identity', () => {
    for (const { value } of BUILDER_TYPES) {
      const component = oneField(value, {
        name: value === 'component' || value === 'blocks' ? 'slot' : 'headline',
        target: 'cta',
        blocks: ['hero'],
        options: ['a'],
      })
      const once = emitSchema(component)
      const parsed = parseSchema(once)
      expect(parsed, value).toMatchObject({ buildable: true })
      if (parsed.buildable !== true) continue
      expect(emitSchema(parsed.component), value).toEqual(once)
    }
  })

  it('round-trips the settings every type carries beside its shape', () => {
    const component: BuilderComponent = {
      title: 'Hero',
      description: 'At the top.',
      preview: 'headline',
      singleton: true,
      page: false,
      fields: [
        {
          ...newField(),
          id: 'f1',
          name: 'headline',
          type: 'text',
          label: 'Headline',
          help: 'One line.',
          required: true,
          translatable: false,
          minLength: 2,
          maxLength: 120,
          default: 'Hi',
        },
        {
          ...newField(),
          id: 'f2',
          name: 'sections',
          type: 'blocks',
          label: 'Sections',
          blocks: ['hero', 'cta'],
          minItems: 1,
          maxItems: 20,
        },
        {
          ...newField(),
          id: 'f3',
          name: 'address',
          type: 'group',
          help: 'Where it happens.',
          fields: [{ ...newField(), id: 'g1', name: 'city', type: 'text', required: true }],
        },
      ],
    }
    const once = emitSchema(component)
    const parsed = parseSchema(once)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(emitSchema(parsed.component)).toEqual(once)
    expect(parsed.component).toMatchObject({
      title: 'Hero',
      description: 'At the top.',
      preview: 'headline',
      singleton: true,
    })
    expect(parsed.component.fields[0]).toMatchObject({
      label: 'Headline',
      help: 'One line.',
      required: true,
      translatable: false,
      minLength: 2,
      maxLength: 120,
      default: 'Hi',
    })
  })

  it('keeps the `$schema` the body declared', () => {
    // `ROOT_KEYWORDS` admits it and the API permits the 2020-12 dialect, so a
    // component that arrived with one parsed cleanly and then lost it on the
    // next save — the builder rewriting a schema it did not open (§3.8).
    const body = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline'] },
    }
    const parsed = parseSchema(body)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.dialect).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(emitSchema(parsed.component)).toEqual(body)
  })

  it('refuses a widget it cannot draw, as it refuses a key it cannot write', () => {
    // An unknown `x-quillet` *key* was refused with a sentence and an unknown
    // *value* was dropped in silence: `widget: "slug"` parsed as Text and
    // re-emitted without it.
    const parsed = parseSchema({
      type: 'object',
      properties: { slug: { type: 'string', 'x-quillet': { widget: 'slug' } } },
      additionalProperties: false,
    })
    expect(parsed.buildable).toBe(false)
    if (parsed.buildable !== false) return
    expect(parsed.reason).toContain('`slug`')
    expect(parsed.reason).toContain('Edit it as JSON.')
  })

  it('keeps a template’s and a plural’s widget and placeholders across the round trip', () => {
    // The API accepts both widgets, so a schema holding them is one the
    // builder is handed; a widget list here that lacked either would drop it
    // on the next save.
    const body = {
      type: 'object',
      properties: {
        greeting: {
          type: 'string',
          default: 'Hello, {{ name }}',
          'x-quillet': { widget: 'template', placeholders: ['name'] },
        },
        items: {
          type: 'object',
          'x-quillet': { label: 'Items', widget: 'plural', placeholders: ['count', 'user.name'] },
        },
      },
      required: ['items'],
      additionalProperties: false,
      'x-quillet': { order: ['greeting', 'items'] },
    }
    const parsed = parseSchema(body)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.fields).toMatchObject([
      { name: 'greeting', type: 'template', placeholders: ['name'], default: 'Hello, {{ name }}' },
      { name: 'items', type: 'plural', placeholders: ['count', 'user.name'] },
    ])
    expect(emitSchema(parsed.component)).toEqual(body)
  })

  it('keeps a template’s length bounds across the round trip, as a text field’s', () => {
    const body = {
      type: 'object',
      properties: {
        greeting: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          'x-quillet': { widget: 'template', placeholders: ['name'] },
        },
      },
      additionalProperties: false,
      'x-quillet': { order: ['greeting'] },
    }
    const parsed = parseSchema(body)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.fields).toMatchObject([
      { name: 'greeting', type: 'template', placeholders: ['name'], minLength: 1, maxLength: 160 },
    ])
    expect(emitSchema(parsed.component)).toEqual(body)
  })

  it('keeps a list field’s default across the round trip', () => {
    // The array branch read `minItems`, `maxItems`, `uniqueItems` and the item
    // type and returned without ever reading `default` — the one asymmetry in
    // twenty-two kinds. It was silent twice over: the baseline holds the
    // re-emitted body as well as the stored one, so the screen was not dirty
    // and the next save deleted the default from the stored schema, and the
    // version comparison runs over the parsed model, so it reported no rows
    // for the change that lost it.
    const once = emitSchema(
      oneField('list', { name: 'tags', itemKind: 'string', minItems: 1, default: ['a', 'b'] }),
    )
    expect((once.properties as Record<string, { default: unknown }>).tags.default).toEqual([
      'a',
      'b',
    ])

    const parsed = parseSchema(once)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.fields[0].default).toEqual(['a', 'b'])
    expect(emitSchema(parsed.component)).toEqual(once)
  })

  it('keeps a list field’s default inside a group too', () => {
    const once = emitSchema({
      title: 'Hero',
      description: '',
      preview: '',
      singleton: false,
      page: false,
      fields: [
        {
          ...newField(),
          id: 'g',
          name: 'address',
          type: 'group',
          fields: [{ ...newField(), id: 'g1', name: 'tags', type: 'list', default: ['a'] }],
        },
      ],
    })
    const parsed = parseSchema(once)
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(parsed.component.fields[0].fields[0].default).toEqual(['a'])
    expect(emitSchema(parsed.component)).toEqual(once)
  })

  it('reads keys the builder does not write as its own defaults', () => {
    // No `additionalProperties`, no `order` — a hand-written schema inside the
    // grammar reopens with nothing lost and is written back the builder's way.
    const parsed = parseSchema({
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' }, blurb: { type: 'string' } },
    })
    expect(parsed).toMatchObject({ buildable: true })
    if (parsed.buildable !== true) return
    expect(emitSchema(parsed.component)['x-quillet']).toEqual({ order: ['headline', 'blurb'] })
    expect(emitSchema(parsed.component).additionalProperties).toBe(false)
  })

  it('gives every row an id of its own, so typing a name cannot remount it', () => {
    const parsed = parseSchema({
      type: 'object',
      properties: { headline: { type: 'string' }, blurb: { type: 'string' } },
    })
    if (parsed.buildable !== true) throw new Error('expected a buildable schema')
    const ids = parsed.component.fields.map((field) => field.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids.every((id) => id !== '')).toBe(true)
  })

  it('names the keyword and the field it has no control for', () => {
    expect(
      parseSchema({
        type: 'object',
        title: 'Hero',
        properties: { headline: { type: 'string', examples: ['Hi'] } },
      }),
    ).toEqual({
      buildable: false,
      reason:
        'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('names a property title, which the builder writes as a label', () => {
    expect(
      parseSchema({
        type: 'object',
        properties: { headline: { type: 'string', title: 'Headline' } },
      }),
    ).toEqual({
      buildable: false,
      reason:
        'This component uses `title` on `headline`, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('names a root keyword it has no control for, as a root', () => {
    expect(
      parseSchema({
        type: 'object',
        properties: { headline: { type: 'string' } },
        deprecated: true,
      }),
    ).toEqual({
      buildable: false,
      reason:
        'This component uses `deprecated` at its root, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('reports the keyword nearest the top when there are two', () => {
    const parsed = parseSchema({
      type: 'object',
      properties: {
        headline: { type: 'string', readOnly: true },
        blurb: { type: 'string', examples: ['x'] },
      },
    })
    expect(parsed).toMatchObject({ buildable: false })
    if (parsed.buildable !== false) return
    expect(parsed.reason).toContain('`readOnly` on `headline`')
  })

  it('gives a dotted path for a keyword inside a group', () => {
    const parsed = parseSchema({
      type: 'object',
      properties: {
        address: { type: 'object', properties: { city: { type: 'string', deprecated: true } } },
      },
    })
    expect(parsed).toMatchObject({ buildable: false })
    if (parsed.buildable !== false) return
    expect(parsed.reason).toContain('`deprecated` on `address.city`')
  })

  it('refuses a text field with a pattern, which it has no control for, rather than drop it', () => {
    const schema = {
      type: 'object',
      properties: {
        slug: { type: 'string', minLength: 1, pattern: '^[a-z-]+$' },
        greeting: {
          type: 'string',
          pattern: '^Hi',
          'x-quillet': { widget: 'template', placeholders: ['name'] },
        },
      },
    }
    // The form edits it, so the refusal is the builder's own.
    expect(analyseSchema(schema)).toMatchObject({ simple: true })
    expect(parseSchema(schema)).toEqual({
      buildable: false,
      reason:
        'This component uses `pattern` on `slug`, which the builder has no control for. Edit it as JSON.',
    })
    const template = { type: 'object', properties: { greeting: schema.properties.greeting } }
    expect(parseSchema(template)).toEqual({
      buildable: false,
      reason:
        'This component uses `pattern` on `greeting`, which the builder has no control for. Edit it as JSON.',
    })
  })

  it('hands a form-uneditable schema the §3.7 sentence, because the shape is the reason', () => {
    const schema = { type: 'object', properties: { a: { pattern: '^x' } } }
    const analysis = analyseSchema(schema)
    expect(analysis).toMatchObject({ simple: false })
    if (analysis.simple !== false) return
    expect(parseSchema(schema)).toEqual({ buildable: false, reason: analysis.reason })
  })
})

describe('what a field may be called', () => {
  const siblings: BuilderField[] = [
    { ...newField(), id: 'f1', name: 'title', type: 'text' },
    { ...newField(), id: 'f2', name: 'blurb', type: 'text' },
  ]

  it.each([
    ['1st', 'Use letters, numbers and underscores, starting with a letter.'],
    ['$ref', 'Use letters, numbers and underscores, starting with a letter.'],
    ['a-b', 'Use letters, numbers and underscores, starting with a letter.'],
    ['', 'Use letters, numbers and underscores, starting with a letter.'],
    ['_component', '`_component` is reserved.'],
    ['title', 'Another field is already called `title`.'],
    ['a'.repeat(65), 'Use at most 64 characters.'],
  ])('refuses %s', (name, message) => {
    expect(nameProblem(name, siblings, 'f3')).toBe(message)
  })

  it('accepts a name, and a field keeping its own', () => {
    expect(nameProblem('headline_2', siblings, 'f3')).toBeNull()
    expect(nameProblem('title', siblings, 'f1')).toBeNull()
    // §3.4's grammar is `^[a-zA-Z][a-zA-Z0-9_]*$`, so a capital is a letter
    // like any other. A rule that refused one here would refuse a property the
    // API accepts, and the sentence — "starting with a letter" — would be
    // describing a rule nobody wrote.
    expect(nameProblem('Headline', siblings, 'f3')).toBeNull()
  })

  it('refuses a $-led name, which would make every body a reference', () => {
    // A property called `$ref` or `$asset` is not merely an odd name: it is the
    // shape delivery reads a reference and an asset pointer out of.
    expect(nameProblem('$asset', siblings, 'f3')).toBe(
      'Use letters, numbers and underscores, starting with a letter.',
    )
  })
})
