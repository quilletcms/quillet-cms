import type { SchemaPath } from '../src/schemas/schema-paths'
import { MAX_FIELDS } from '../src/schemas/validate'
import {
  PLURAL_FORM_IS_TEXT,
  validatePlurals,
  validateTemplates,
} from '../src/schemas/widget-rules'

const PATHS: SchemaPath[] = [
  { path: 'title', translatable: true },
  { path: 'greeting', widget: 'template', placeholders: ['name'], translatable: true },
  { path: 'items.*.note', widget: 'template', placeholders: [], translatable: true },
  {
    path: 'blocks.*.line',
    widget: 'template',
    placeholders: ['count'],
    translatable: true,
    branches: [{ at: 'blocks.*', name: 'counter' }],
  },
]

describe('validateTemplates', () => {
  it('accepts text whose placeholders are the declared ones', () => {
    expect(
      validateTemplates(
        { title: '{{ anything }}', greeting: 'Hi {{ name }}', items: [{ note: 'Plain' }] },
        PATHS,
      ),
    ).toEqual({})
  })

  it('names every template field whose placeholders differ, by its body path', () => {
    expect(
      validateTemplates(
        {
          greeting: 'Hi',
          items: [{ note: 'Fine' }, { note: 'Hi {{ name }}' }],
          blocks: [
            { _component: 'counter', line: 'No count' },
            { _component: 'other', line: 'Not a template here' },
          ],
        },
        PATHS,
      ),
    ).toEqual({
      'content.greeting': 'Use exactly these placeholders: {{ name }}.',
      'content.items.1.note': 'This text takes no placeholders.',
      'content.blocks.0.line': 'Use exactly these placeholders: {{ count }}.',
    })
  })

  it('leaves a value that is not text to the schema', () => {
    expect(validateTemplates({ greeting: 7 }, PATHS)).toEqual({})
    expect(validateTemplates(null, PATHS)).toEqual({})
  })

  it('names at most the answer cap of fields, however many values fail', () => {
    const items = Array.from({ length: MAX_FIELDS * 4 }, () => ({ note: 'Hi {{ name }}' }))
    const fields = validateTemplates({ items }, PATHS)

    expect(Object.keys(fields)).toHaveLength(MAX_FIELDS)
    expect(Object.keys(fields)).toEqual(
      Array.from({ length: MAX_FIELDS }, (_, index) => `content.items.${index}.note`),
    )
  })
})

describe('validatePlurals', () => {
  const paths: SchemaPath[] = [
    { path: 'items', widget: 'plural', placeholders: ['count'], translatable: true },
  ]

  it('names a plural whose forms are not its locale’s, at the field', () => {
    expect(
      validatePlurals(
        { items: { one: '{{ count }} річ', other: '{{ count }} речей' } },
        paths,
        'uk-UA',
      ),
    ).toEqual({ 'content.items': 'Give exactly these forms for uk-UA: one, few, many, other.' })
  })

  it('names a form whose placeholders differ, at the form', () => {
    expect(
      validatePlurals({ items: { one: '1 item', other: '{{ count }} items' } }, paths, 'en-US'),
    ).toEqual({ 'content.items.one': 'Use exactly these placeholders: {{ count }}.' })
  })

  it('does not check a row that leaves the field out', () => {
    expect(validatePlurals({}, paths, 'uk-UA')).toEqual({})
  })

  it('accepts exactly the locale’s forms, in any order', () => {
    expect(
      validatePlurals(
        {
          items: {
            other: '{{ count }} речі',
            many: '{{ count }} речей',
            few: '{{ count }} речі',
            one: '{{ count }} річ',
          },
        },
        paths,
        'uk-UA',
      ),
    ).toEqual({})
  })

  it('refuses a form too many as firmly as a form too few', () => {
    expect(
      validatePlurals(
        { items: { zero: 'none', one: '{{ count }} item', other: '{{ count }} items' } },
        paths,
        'en-US',
      ),
    ).toEqual({ 'content.items': 'Give exactly these forms for en-US: one, other.' })
  })

  it('names a form that is empty or not text', () => {
    expect(validatePlurals({ items: { one: '', other: 7 } }, paths, 'en-US')).toEqual({
      'content.items.one': PLURAL_FORM_IS_TEXT,
      'content.items.other': PLURAL_FORM_IS_TEXT,
    })
  })

  it('holds a plural that declares no placeholders to none', () => {
    expect(
      validatePlurals(
        { items: { other: '{{ count }}' } },
        [{ path: 'items', widget: 'plural', placeholders: [], translatable: true }],
        'ja-JP',
      ),
    ).toEqual({ 'content.items.other': 'This text takes no placeholders.' })
  })

  it('leaves a value that is not an object to the schema', () => {
    expect(validatePlurals({ items: 'one item' }, paths, 'en-US')).toEqual({})
    expect(validatePlurals({ items: null }, paths, 'en-US')).toEqual({})
    expect(validatePlurals(null, paths, 'en-US')).toEqual({})
  })

  it('checks a plural in every block of a list, under its branch', () => {
    expect(
      validatePlurals(
        {
          blocks: [
            { _component: 'cart', items: { one: '{{ count }} item', other: '{{ count }} items' } },
            { _component: 'cart', items: { other: '{{ count }} items' } },
            { _component: 'other', items: 'not a plural here' },
          ],
        },
        [
          {
            path: 'blocks.*.items',
            widget: 'plural',
            placeholders: ['count'],
            translatable: true,
            branches: [{ at: 'blocks.*', name: 'cart' }],
          },
        ],
        'en-US',
      ),
    ).toEqual({ 'content.blocks.1.items': 'Give exactly these forms for en-US: one, other.' })
  })

  it('fills the map the template rule began, and stops at the answer cap with it', () => {
    const fields = validateTemplates(
      { items: Array.from({ length: MAX_FIELDS - 1 }, () => ({ note: '{{ x }}' })) },
      PATHS,
    )
    const list: SchemaPath[] = [
      { path: 'plurals.*', widget: 'plural', placeholders: [], translatable: true },
    ]
    validatePlurals({ plurals: [{ one: 'a' }, { one: 'b' }, { one: 'c' }] }, list, 'en-US', fields)

    expect(Object.keys(fields)).toHaveLength(MAX_FIELDS)
    expect(fields['content.plurals.0']).toBe('Give exactly these forms for en-US: one, other.')
    expect(fields).not.toHaveProperty('content.plurals.1')
  })

  it('returns an already full map unwalked', () => {
    const fields = Object.fromEntries(
      Array.from({ length: MAX_FIELDS }, (_, index) => [`content.f${index}`, 'x']),
    )
    validatePlurals({ items: { other: 'x' } }, paths, 'en-US', fields)
    expect(Object.keys(fields)).toHaveLength(MAX_FIELDS)
  })
})
