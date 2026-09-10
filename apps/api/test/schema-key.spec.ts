import { isSchemaKey, schemaNameOf, typeNameOf } from '../src/schemas/schema-key'

/** A key, whether it is under the reserved folder, and the schema it names. */
const keys: [key: string, isSchema: boolean, name: string | null][] = [
  ['_schemas/hero', true, 'hero'],
  ['_schemas/faq-item', true, 'faq-item'],
  ['_schemas/nested/hero', true, null],
  ['_schemas/_index', true, null],
  ['landing/hero', false, null],
  ['_schemas', false, null],
]

describe('schema keys', () => {
  it.each(keys)('%s → isSchemaKey %s, name %s', (key, isSchema, name) => {
    expect(isSchemaKey(key)).toBe(isSchema)
    expect(schemaNameOf(key)).toBe(name)
  })

  it.each([
    ['hero', 'Hero'],
    ['faq-item', 'FaqItem'],
    ['2col-layout', 'N2colLayout'],
  ])('typeNameOf(%s) = %s', (name, expected) => {
    expect(typeNameOf(name)).toBe(expected)
  })
})
