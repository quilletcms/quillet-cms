import {
  BAD_FIELD_NAME,
  LAKE_FIELD_IS_REFERENCE,
  LAKE_IS_OBJECT,
  RESERVED_FIELD_NAME,
  TOO_MANY_LAKE_FIELDS,
  isFieldName,
  lakeCannotHold,
  lakeShapeErrors,
  readLakeFields,
} from '../src/documents/lake-rules'

describe('lake rules', () => {
  it.each([
    ['done', true],
    ['_private', true],
    ['cardDeclined2', true],
    ['card-declined', false],
    ['2fa', false],
    ['', false],
    ['a'.repeat(64), true],
    ['a'.repeat(65), false],
    ['__proto__', false],
  ])('isFieldName(%s) is %s', (name, ok) => {
    expect(isFieldName(name)).toBe(ok)
  })

  it('accepts the design’s lake, a copy that does not exist yet and a singleton', () => {
    expect(
      lakeShapeErrors({
        done: { $ref: 'common/done' },
        gone: { $ref: 'errors/expired' },
        site: { $ref: '_singletons/settings' },
      }),
    ).toBeNull()
  })

  it('names every bad entry by its field', () => {
    expect(
      lakeShapeErrors({
        'card-declined': { $ref: 'a' },
        done: 'Done',
        both: { $ref: 'a', x: 1 },
        idx: { $ref: 'docs/_index' },
        sch: { $ref: '_schemas/hero' },
        lak: { $ref: '_lakes/other' },
        bad: { $ref: 'Not A Key' },
      }),
    ).toEqual({
      'card-declined': BAD_FIELD_NAME,
      done: LAKE_FIELD_IS_REFERENCE,
      both: LAKE_FIELD_IS_REFERENCE,
      idx: lakeCannotHold('docs/_index'),
      sch: lakeCannotHold('_schemas/hero'),
      lak: lakeCannotHold('_lakes/other'),
      bad: expect.stringContaining('"Not A Key"'),
    })
  })

  it('refuses a body that is not an object, and the 1001st field', () => {
    expect(lakeShapeErrors(['x'])).toEqual({ '': LAKE_IS_OBJECT })
    const many = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`f${i}`, { $ref: `c/k${i}` }]),
    )
    expect(lakeShapeErrors(many)).toEqual({ '': TOO_MANY_LAKE_FIELDS })
  })

  it('reads a stored body tolerantly, in body order', () => {
    expect(
      readLakeFields({
        b: { $ref: 'x/b' },
        'Bad-Name': { $ref: 'x/c' },
        text: 'Done',
        a: { $ref: '_schemas/hero' },
      }),
    ).toEqual([
      { name: 'b', key: 'x/b', usable: true },
      { name: 'a', key: '_schemas/hero', usable: false },
    ])
    expect(readLakeFields('nope')).toEqual([])
  })

  describe('__proto__', () => {
    // JSON.parse makes `__proto__` an own property, as a request body would.
    const body = (): unknown => JSON.parse('{"__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}')

    it('is refused by its own name with a sentence that says why', () => {
      expect(lakeShapeErrors(body())).toEqual({ ['__proto__']: RESERVED_FIELD_NAME })
    })

    it('is dropped by a reader', () => {
      expect(readLakeFields(body())).toEqual([{ name: 'ok', key: 'a/b', usable: true }])
    })
  })
})
