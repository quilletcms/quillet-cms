import {
  BAD_LAKE_PATH,
  LAKE_FIELD_IS_REFERENCE,
  LAKE_IS_OBJECT,
  LAKE_PATH_TOO_DEEP,
  LAKE_PATH_TOO_LONG,
  RESERVED_PATH_SEGMENT,
  TOO_MANY_LAKE_FIELDS,
  isLakePath,
  lakeCannotHold,
  lakePathError,
  lakePathInsideCopy,
  lakeShapeErrors,
  readLakeFields,
} from '../src/documents/lake-rules'
import { MAX_FIELDS } from '../src/schemas/validate'

describe('lake rules', () => {
  it.each([
    ['done', true],
    ['_private', true],
    ['cardDeclined2', true],
    ['a'.repeat(64), true], // every 1.4.0 field name is still a path
    ['card-declined', true],
    ['2fa', true],
    ['404', true],
    ['errors.card-declined', true],
    ['general.buttons.add', true],
    ['constructor', true],
    ['errors.toString', true],
    ['a.b.c.d.e.f.g.h', true], // 8 segments
    ['a'.repeat(256), true],
    ['', false],
    ['.a', false],
    ['a.', false],
    ['a..b', false],
    ['card declined', false],
    ['a/b', false],
    ['$ref', false],
    ['ünï', false],
    ['a.b.c.d.e.f.g.h.i', false], // 9 segments
    ['a'.repeat(257), false],
    ['__proto__', false],
    ['a.__proto__.b', false],
  ])('isLakePath(%s) is %s', (path, ok) => {
    expect(isLakePath(path)).toBe(ok)
  })

  it.each([
    ['a..b', BAD_LAKE_PATH],
    ['card declined', BAD_LAKE_PATH],
    ['errors.__proto__', RESERVED_PATH_SEGMENT],
    ['a.b.c.d.e.f.g.h.i', LAKE_PATH_TOO_DEEP],
    ['a'.repeat(257), LAKE_PATH_TOO_LONG],
  ])('lakePathError(%s) says why', (path, message) => {
    expect(lakePathError(path)).toBe(message)
  })

  it('states the limits in its sentences', () => {
    expect(LAKE_PATH_TOO_DEEP).toBe('A path has at most 8 segments.')
    expect(LAKE_PATH_TOO_LONG).toBe('A path is at most 256 characters.')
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
        'card declined': { $ref: 'a' },
        done: 'Done',
        both: { $ref: 'a', x: 1 },
        idx: { $ref: 'docs/_index' },
        sch: { $ref: '_schemas/hero' },
        lak: { $ref: '_lakes/other' },
        bad: { $ref: 'Not A Key' },
      }),
    ).toEqual({
      'card declined': BAD_LAKE_PATH,
      done: LAKE_FIELD_IS_REFERENCE,
      both: LAKE_FIELD_IS_REFERENCE,
      idx: lakeCannotHold('docs/_index'),
      sch: lakeCannotHold('_schemas/hero'),
      lak: lakeCannotHold('_lakes/other'),
      bad: expect.stringContaining('"Not A Key"'),
    })
  })

  it('refuses a body that is not an object and the 10001st field, and accepts the 10000th', () => {
    expect(lakeShapeErrors(['x'])).toEqual({ '': LAKE_IS_OBJECT })
    const lakeOf = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, { $ref: `c/k${i}` }]))
    expect(lakeShapeErrors(lakeOf(10000))).toBeNull()
    expect(lakeShapeErrors(lakeOf(10001))).toEqual({ '': TOO_MANY_LAKE_FIELDS })
    expect(TOO_MANY_LAKE_FIELDS).toBe('A data lake holds at most 10000 fields.')
  })

  it('names the first fifty bad fields in stored order, as a schema refusal does', () => {
    // 10,000 bad fields would otherwise be a refusal of megabytes.
    const body = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`bad path ${i}`, { $ref: 'c/k' }]),
    )
    const errors = lakeShapeErrors({ fine: { $ref: 'c/k' }, ...body })
    expect(MAX_FIELDS).toBe(50)
    expect(Object.keys(errors ?? {})).toEqual(
      Array.from({ length: MAX_FIELDS }, (_, i) => `bad path ${i}`),
    )
    expect(Object.values(errors ?? {}).every((message) => message === BAD_LAKE_PATH)).toBe(true)
  })

  it('accepts a nested lake beside 1.4.0 names', () => {
    expect(
      lakeShapeErrors({
        'errors.card-declined': { $ref: 'errors/card-declined' },
        'general.buttons.add': { $ref: 'general/buttons/add' },
        done: { $ref: 'common/done' },
        cardDeclined: { $ref: 'errors/card-declined' },
      }),
    ).toBeNull()
  })

  it('refuses a path inside a copy, at the longer path, naming both', () => {
    expect(
      lakeShapeErrors({
        'errors.card-declined': { $ref: 'a/b' }, // before its copy: order does not matter
        errors: { $ref: 'a/b' },
        'errors.expired': { $ref: 'a/b' },
        done: { $ref: 'a/b' },
      }),
    ).toEqual({
      'errors.card-declined': lakePathInsideCopy('errors.card-declined', 'errors'),
      'errors.expired': lakePathInsideCopy('errors.expired', 'errors'),
    })
    expect(lakePathInsideCopy('errors.card-declined', 'errors')).toBe(
      '"errors.card-declined" is inside "errors", which is already a copy. A path is a copy or a group, not both.',
    )
  })

  it('names the nearest copy in a chain', () => {
    // Review Focus 3
    expect(
      lakeShapeErrors({ 'a.b.c': { $ref: 'x/y' }, a: { $ref: 'x/y' }, 'a.b': { $ref: 'x/y' } }),
    ).toEqual({
      'a.b.c': lakePathInsideCopy('a.b.c', 'a.b'),
      'a.b': lakePathInsideCopy('a.b', 'a'),
    })
  })

  it('counts a copy with a bad value as a copy, and reports each problem once', () => {
    // Review Focus 2
    expect(lakeShapeErrors({ errors: 'Done', 'errors.x': 'Also' })).toEqual({
      errors: LAKE_FIELD_IS_REFERENCE,
      'errors.x': lakePathInsideCopy('errors.x', 'errors'),
    })
  })

  it('reads a stored body tolerantly, in body order', () => {
    expect(
      readLakeFields({
        b: { $ref: 'x/b' },
        'Bad Name': { $ref: 'x/c' },
        'a..b': { $ref: 'x/c' },
        text: 'Done',
        a: { $ref: '_schemas/hero' },
      }),
    ).toEqual([
      { path: 'b', key: 'x/b', usable: true },
      { path: 'a', key: '_schemas/hero', usable: false },
    ])
    expect(readLakeFields('nope')).toEqual([])
  })

  it('drops a path inside a copy and keeps the copy, whatever the order', () => {
    expect(
      readLakeFields({
        'errors.card-declined': { $ref: 'e/c' },
        errors: { $ref: 'e/all' },
        'a.b.c': { $ref: 'x/c' },
        'a.b': { $ref: 'x/b' },
        'page.title': { $ref: 'p/t' },
      }),
    ).toEqual([
      { path: 'errors', key: 'e/all', usable: true },
      { path: 'a.b', key: 'x/b', usable: true },
      { path: 'page.title', key: 'p/t', usable: true },
    ])
  })

  it('lets an entry it drops make no group', () => {
    // Review Focus 2
    expect(readLakeFields({ errors: 'Done', 'errors.x': { $ref: 'e/x' } })).toEqual([
      { path: 'errors.x', key: 'e/x', usable: true },
    ])
  })

  it('keeps an unusable copy as the copy a deeper path sits inside', () => {
    expect(readLakeFields({ a: { $ref: '_schemas/hero' }, 'a.b': { $ref: 'x/b' } })).toEqual([
      { path: 'a', key: '_schemas/hero', usable: false },
    ])
  })

  describe('__proto__', () => {
    // JSON.parse makes `__proto__` an own property, as a request body would.
    const body = (): unknown =>
      JSON.parse('{"__proto__":{"$ref":"a/b"},"a.__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}')

    it('is refused by its own name with a sentence that says why', () => {
      expect(lakeShapeErrors(body())).toEqual({
        ['__proto__']: RESERVED_PATH_SEGMENT,
        'a.__proto__': RESERVED_PATH_SEGMENT,
      })
    })

    it('is dropped by a reader', () => {
      expect(readLakeFields(body())).toEqual([{ path: 'ok', key: 'a/b', usable: true }])
    })
  })
})
