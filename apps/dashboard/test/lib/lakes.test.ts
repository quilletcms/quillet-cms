import { describe, expect, it } from 'vitest'
import type { LakeField } from '@/api/hooks/lakes'
import { copy } from '@/lib/copy'
import {
  fieldNameProblem,
  lakeLoadSnippet,
  lakePath,
  LOCALE_STATE_MARK,
  localeStateLabel,
  readLakeBody,
  emptyReason,
  lakeNotice,
  servedFromDefault,
  servedIn,
  suggestFieldName,
  unpublishedFields,
  writeLakeBody,
} from '@/lib/lakes'

/** A field as the fields route answers it, with only what a test cares about stated. */
/** The project's locales, in its own order. */
const LOCALES = ['en-US', 'uk-UA', 'de-DE']

function field(overrides: Partial<LakeField> = {}): LakeField {
  return {
    name: 'done',
    key: 'common/done',
    exists: true,
    type: 'text',
    title: 'Done',
    locales: { 'en-US': { state: 'published', preview: 'Done' } },
    ...overrides,
  }
}

describe('a lake body', () => {
  it('reads a body into entries in stored order, dropping anything that is not a named bare reference', () => {
    expect(
      readLakeBody({
        done: { $ref: 'common/done' },
        'bad-name': { $ref: 'x' },
        extra: { $ref: 'a', more: 1 },
        n: 'text',
        cardDeclined: { $ref: 'errors/card-declined' },
      }),
    ).toEqual([
      { name: 'done', key: 'common/done' },
      { name: 'cardDeclined', key: 'errors/card-declined' },
    ])
    expect(readLakeBody(null)).toEqual([])
    expect(readLakeBody(['x'])).toEqual([])
    expect(readLakeBody('text')).toEqual([])
  })

  it('drops a field called __proto__, which the API refuses and a plain object cannot hold', () => {
    // `JSON.parse` makes `__proto__` an own property, which is how a body
    // written past the dashboard would arrive.
    const body: unknown = JSON.parse('{"__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}')
    expect(readLakeBody(body)).toEqual([{ name: 'ok', key: 'a/b' }])
  })

  it('drops a name longer than 64 characters', () => {
    expect(readLakeBody({ ['a'.repeat(65)]: { $ref: 'a/b' } })).toEqual([])
  })

  it('writes entries back in order', () => {
    expect(
      Object.keys(
        writeLakeBody([
          { name: 'b', key: 'x/b' },
          { name: 'a', key: 'x/a' },
        ]),
      ),
    ).toEqual(['b', 'a'])
    expect(writeLakeBody([{ name: 'done', key: 'common/done' }])).toEqual({
      done: { $ref: 'common/done' },
    })
  })

  it('never writes a name through the prototype', () => {
    const body = writeLakeBody([{ name: '__proto__', key: 'a/b' }])
    expect(Object.getPrototypeOf(body)).toBe(Object.prototype)
    expect(Object.hasOwn(body, '__proto__')).toBe(true)
  })
})

describe('a field name', () => {
  it('names what is wrong with a field name', () => {
    expect(fieldNameProblem('', [])).toBe(copy.lakes.fieldNameEmpty)
    expect(fieldNameProblem('card-declined', [])).toBe(copy.lakes.fieldNameGrammar)
    expect(fieldNameProblem('9lives', [])).toBe(copy.lakes.fieldNameGrammar)
    expect(fieldNameProblem('a'.repeat(65), [])).toBe(copy.lakes.fieldNameLong)
    expect(fieldNameProblem('a'.repeat(64), [])).toBeNull()
    expect(fieldNameProblem('done', ['done'])).toBe(copy.lakes.fieldNameTaken)
    expect(fieldNameProblem('Done', ['done'])).toBeNull() // case-sensitive
    expect(fieldNameProblem('_private', [])).toBeNull()
  })

  it('refuses __proto__ as reserved, which the grammar alone would allow', () => {
    expect(fieldNameProblem('__proto__', [])).toBe(copy.lakes.fieldNameReserved)
  })

  it('suggests a camelCase name from the key, with a numeric suffix when taken', () => {
    expect(suggestFieldName('errors/card-declined', new Set())).toBe('cardDeclined')
    expect(suggestFieldName('a/card.declined_now', new Set())).toBe('cardDeclinedNow')
    expect(suggestFieldName('common/done', new Set(['done']))).toBe('done2')
    expect(suggestFieldName('common/done', new Set(['done', 'done2']))).toBe('done3')
    expect(suggestFieldName('errors/404', new Set())).toBe('_404') // Review Focus 4
    expect(suggestFieldName('hero', new Set())).toBe('hero')
    const long = suggestFieldName(`x/${'a'.repeat(70)}`, new Set())
    expect(long).toHaveLength(64)
    const suffixed = suggestFieldName(`x/${'a'.repeat(70)}`, new Set([long]))
    expect(suffixed).toHaveLength(64)
    expect(suffixed.endsWith('2')).toBe(true)
  })

  it('suggests only names the rules accept', () => {
    for (const key of ['errors/card-declined', 'errors/404', 'a/1-2-3', `x/${'9'.repeat(80)}`]) {
      expect(fieldNameProblem(suggestFieldName(key, new Set()), [])).toBeNull()
    }
  })
})

describe('a locale’s state', () => {
  it('has a mark for every state', () => {
    expect(LOCALE_STATE_MARK).toEqual({ published: '✓', inherited: '↩', draft: '✎', missing: '✗' })
  })

  it('labels every locale state in words', () => {
    expect(localeStateLabel('published', 'uk-UA', 'en-US')).toBe('uk-UA: published')
    expect(localeStateLabel('inherited', 'de-DE', 'en-US')).toBe('de-DE: inherited from en-US')
    expect(localeStateLabel('draft', 'uk-UA', 'en-US')).toBe('uk-UA: draft, not published')
    expect(localeStateLabel('missing', 'uk-UA', 'en-US')).toBe('uk-UA: nothing published')
  })

  it('says a value comes from the default locale when delivery falls back to it', () => {
    expect(servedFromDefault('inherited', true, 'de-DE', 'en-US')).toBe(true)
    // A draft translation is served the default's published version, if any.
    expect(servedFromDefault('draft', true, 'uk-UA', 'en-US')).toBe(true)
    expect(servedFromDefault('draft', false, 'uk-UA', 'en-US')).toBe(false)
    expect(servedFromDefault('published', true, 'uk-UA', 'en-US')).toBe(false)
    expect(servedFromDefault('missing', false, 'uk-UA', 'en-US')).toBe(false)
    expect(servedFromDefault(undefined, false, 'uk-UA', 'en-US')).toBe(false)
    // The default locale has nothing to fall back to.
    expect(servedFromDefault('draft', true, 'en-US', 'en-US')).toBe(false)
  })

  it('says whose version is served from the states alone, for a json copy as for text', () => {
    const json = (locales: LakeField['locales']) => field({ type: 'json', locales })
    // A draft in the default locale only: nothing anywhere.
    const drafted = json({ 'en-US': { state: 'draft' }, 'de-DE': { state: 'missing' } })
    expect(servedIn(drafted, 'en-US', 'en-US')).toBeNull()
    expect(servedIn(drafted, 'de-DE', 'en-US')).toBeNull()
    // Published in the default locale: its own there, the default's elsewhere —
    // whether the other locale has no row or only a draft of its own.
    const live = json({
      'en-US': { state: 'published' },
      'de-DE': { state: 'inherited' },
      'uk-UA': { state: 'draft' },
    })
    expect(servedIn(live, 'en-US', 'en-US')).toBe('own')
    expect(servedIn(live, 'de-DE', 'en-US')).toBe('default')
    expect(servedIn(live, 'uk-UA', 'en-US')).toBe('default')
    // A translation of its own, and a copy that is not there.
    expect(servedIn(json({ 'de-DE': { state: 'published' } }), 'de-DE', 'en-US')).toBe('own')
    expect(servedIn(field({ exists: false, locales: {} }), 'en-US', 'en-US')).toBeNull()
  })
})

describe('a lake about to be published', () => {
  it('lists the fields a publish would deliver empty: no copy, or nothing published in the default locale', () => {
    const done = field()
    const expired = field({
      name: 'expired',
      key: 'errors/expired',
      exists: false,
      type: null,
      title: null,
      locales: {},
    })
    const retry = field({
      name: 'retry',
      key: 'errors/retry',
      locales: { 'en-US': { state: 'draft' }, 'uk-UA': { state: 'missing' } },
    })
    // Published in the default locale and nowhere else: every locale is served.
    const declined = field({
      name: 'cardDeclined',
      key: 'errors/card-declined',
      locales: {
        'en-US': { state: 'published', preview: 'Card declined' },
        'uk-UA': { state: 'inherited', preview: 'Card declined' },
      },
    })
    expect(unpublishedFields([done, expired, retry, declined], 'en-US').map((f) => f.name)).toEqual(
      ['expired', 'retry'],
    )
    expect(unpublishedFields([done, declined], 'en-US')).toEqual([])
  })

  it('says why each such field is empty: no copy, nothing published, or published only elsewhere', () => {
    expect(
      emptyReason(field({ exists: false, type: null, locales: {} }), 'en-US', LOCALES),
    ).toEqual({ kind: 'noCopy' })
    expect(
      emptyReason(
        field({ locales: { 'en-US': { state: 'draft' }, 'de-DE': { state: 'draft' } } }),
        'en-US',
        LOCALES,
      ),
    ).toEqual({ kind: 'notPublished' })
    expect(
      emptyReason(
        field({
          locales: {
            'en-US': { state: 'draft' },
            'uk-UA': { state: 'published', preview: 'Готово' },
            'de-DE': { state: 'published', preview: 'Fertig' },
          },
        }),
        'en-US',
        LOCALES,
      ),
    ).toEqual({ kind: 'publishedOnlyIn', locales: ['uk-UA', 'de-DE'] })
  })

  it('names the locales a copy is published in in the project’s order, not the answer’s', () => {
    const published = field({
      locales: {
        'de-DE': { state: 'published', preview: 'Fertig' },
        'en-US': { state: 'draft' },
        'fr-FR': { state: 'published', preview: 'Terminé' },
        'uk-UA': { state: 'published', preview: 'Готово' },
      },
    })
    expect(emptyReason(published, 'en-US', LOCALES)).toEqual({
      kind: 'publishedOnlyIn',
      // fr-FR is not one of the project's: after the ones that are.
      locales: ['uk-UA', 'de-DE', 'fr-FR'],
    })
  })

  it('decides once what the publish notice says, and when it says nothing', () => {
    const retry = field({ name: 'retry', locales: { 'en-US': { state: 'draft' } } })
    expect(lakeNotice(undefined, false, 'en-US', LOCALES)).toEqual({ kind: 'checking' })
    expect(lakeNotice([retry], true, 'en-US', LOCALES)).toEqual({ kind: 'failed' })
    expect(lakeNotice([field()], false, 'en-US', LOCALES)).toBeNull()
    expect(lakeNotice([field(), retry], false, 'en-US', LOCALES)).toEqual({
      kind: 'empty',
      fields: [{ field: retry, reason: { kind: 'notPublished' } }],
    })
  })
})

describe('where a lake is', () => {
  it('spells the SDK call', () => {
    expect(lakeLoadSnippet('checkout-errors', 'uk-UA')).toBe(
      "await q.lake('checkout-errors', { locale: 'uk-UA' })",
    )
  })

  it('is a page under the project', () => {
    expect(lakePath('acme', 'checkout-errors')).toBe('/p/acme/lakes/checkout-errors')
  })
})
