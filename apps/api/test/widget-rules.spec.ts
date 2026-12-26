import type { SchemaPath } from '../src/schemas/schema-paths'
import { MAX_FIELDS } from '../src/schemas/validate'
import { validateTemplates } from '../src/schemas/widget-rules'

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
