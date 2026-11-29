import { describe, expect, it } from 'vitest'
import type { LakeField } from '@/api/hooks/lakes'
import { copy } from '@/lib/copy'
import {
  comparePaths,
  isLakePath,
  pathGrammarProblem,
  pathProblems,
  pathSorter,
  suggestFieldPath,
  lakeLoadSnippet,
  lakePath,
  LOCALE_STATE_MARK,
  localeStateLabel,
  readLakeBody,
  emptyReason,
  lakeNotice,
  servedFromDefault,
  servedIn,
  sortByPath,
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
  it('reads a body into entries in stored order, dropping anything that is not a bare reference', () => {
    expect(
      readLakeBody({
        done: { $ref: 'common/done' },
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

  it('reads dotted paths in stored order, dropping a name that is not a path', () => {
    const ref = (key: string) => ({ $ref: key })
    expect(
      readLakeBody({
        'errors.card-declined': ref('errors/card-declined'),
        'errors..x': ref('a/b'),
        'a/b': ref('a/b'),
        'a.b.c.d.e.f.g.h.i': ref('a/b'),
        ['a'.repeat(257)]: ref('a/b'),
        done: ref('common/done'),
      }),
    ).toEqual([
      { name: 'errors.card-declined', key: 'errors/card-declined' },
      { name: 'done', key: 'common/done' },
    ])
  })

  it('drops an entry inside another entry’s path and keeps the copy, whichever comes first', () => {
    const ref = (key: string) => ({ $ref: key })
    expect(
      readLakeBody({
        'errors.card-declined': ref('x/a'),
        errors: ref('x/b'),
        'errors.x.y': ref('x/c'),
        done: ref('x/d'),
      }),
    ).toEqual([
      { name: 'errors', key: 'x/b' },
      { name: 'done', key: 'x/d' },
    ])
  })

  it('drops a field called __proto__, which the API refuses and a plain object cannot hold', () => {
    // `JSON.parse` makes `__proto__` an own property, which is how a body
    // written past the dashboard would arrive.
    const body: unknown = JSON.parse('{"__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}')
    expect(readLakeBody(body)).toEqual([{ name: 'ok', key: 'a/b' }])
  })

  it('drops a path with a __proto__ segment', () => {
    expect(readLakeBody(JSON.parse('{"a.__proto__":{"$ref":"a/b"},"ok":{"$ref":"a/b"}}'))).toEqual([
      { name: 'ok', key: 'a/b' },
    ])
  })

  it('reads a 1.4.0 lake exactly as before', () => {
    const body = {
      done: { $ref: 'common/done' },
      cardDeclined: { $ref: 'errors/card-declined' },
      expired: { $ref: 'errors/expired' },
    }
    expect(readLakeBody(body).map((e) => e.name)).toEqual(['done', 'cardDeclined', 'expired'])
    expect(JSON.stringify(writeLakeBody(readLakeBody(body)))).toBe(JSON.stringify(body))
  })

  it('writes a dotted path as one flat property', () => {
    expect(writeLakeBody([{ name: 'errors.card-declined', key: 'errors/card-declined' }])).toEqual({
      'errors.card-declined': { $ref: 'errors/card-declined' },
    })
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

describe('a path', () => {
  it('names what is wrong with one path, as typed', () => {
    expect(pathGrammarProblem('')).toBe(copy.lakes.pathEmpty)
    for (const bad of ['errors..x', '.errors', 'errors.', 'errors/x', 'card declined', 'café'])
      expect(pathGrammarProblem(bad)).toBe(copy.lakes.pathSegment)
    expect(pathGrammarProblem('a.__proto__')).toBe(copy.lakes.pathReserved)
    expect(pathGrammarProblem('a'.repeat(257))).toBe(copy.lakes.pathLong(256))
    expect(pathGrammarProblem('a'.repeat(256))).toBeNull()
    expect(pathGrammarProblem('a.b.c.d.e.f.g.h.i')).toBe(copy.lakes.pathDeep(8))
    expect(pathGrammarProblem('a.b.c.d.e.f.g.h')).toBeNull()
    for (const good of [
      'errors.card-declined',
      '404',
      'constructor',
      'toString.x',
      '_private',
      'cardDeclined',
    ])
      expect(pathGrammarProblem(good)).toBeNull()
  })

  it('says whether a string is a path', () => {
    expect(isLakePath('errors.card-declined')).toBe(true)
    expect(isLakePath('errors..x')).toBe(false)
    expect(isLakePath('')).toBe(false)
  })

  it('finds duplicates, case-sensitively', () => {
    expect(pathProblems(['done', 'done'])).toEqual([copy.lakes.pathTaken, copy.lakes.pathTaken])
    expect(pathProblems(['done', 'Done'])).toEqual([null, null])
  })

  it('names the other path when a copy and a group meet', () => {
    expect(pathProblems(['errors', 'errors.card-declined'])).toEqual([
      copy.lakes.pathHasCopies('errors.card-declined'),
      copy.lakes.pathInsideCopy('errors'),
    ])
    // The nearest copy is named; "inside" wins over "has copies"; the first inner path by comparePaths is named.
    expect(pathProblems(['a.b.c', 'a', 'a.b'])).toEqual([
      copy.lakes.pathInsideCopy('a.b'),
      copy.lakes.pathHasCopies('a.b'),
      copy.lakes.pathInsideCopy('a'),
    ])
    expect(pathProblems(['errors-x', 'errors.y'])).toEqual([null, null])
  })

  it('lets only a valid path take part in a clash, and says taken before clash', () => {
    expect(pathProblems(['errors', 'errors..x'])).toEqual([null, copy.lakes.pathSegment])
    expect(pathProblems(['errors', 'errors', 'errors.x'])).toEqual([
      copy.lakes.pathTaken,
      copy.lakes.pathTaken,
      copy.lakes.pathInsideCopy('errors'),
    ])
  })

  it('finds nothing wrong with a 1.4.0 lake or with object-method names', () => {
    expect(pathProblems(['done', 'cardDeclined', 'expired', 'retry'])).toEqual([
      null,
      null,
      null,
      null,
    ])
    expect(pathProblems(['constructor', 'toString.x', 'hasOwnProperty'])).toEqual([
      null,
      null,
      null,
    ])
  })

  it('orders paths segment by segment, numbers by value, a group’s rows together', () => {
    const paths = ['item-10', 'b.a', 'a-b', 'a.c', 'B', 'a.b', 'item-2', 'a']
    expect([...paths].sort(comparePaths)).toEqual([
      'a',
      'a.b',
      'a.c',
      'a-b',
      'b.a',
      'B',
      'item-2',
      'item-10',
    ])
  })

  it('sorts rows by path and keeps a held row where its old path put it', () => {
    const rows = [
      { id: '1', name: 'zeta' },
      { id: '2', name: 'alpha' },
      { id: '3', name: 'mid' },
    ]
    expect(sortByPath(rows).map((r) => r.id)).toEqual(['2', '3', '1'])
    const typed = rows.map((r) => (r.id === '2' ? { ...r, name: 'zzz' } : r))
    expect(sortByPath(typed, { id: '2', name: 'alpha' }).map((r) => r.id)).toEqual(['2', '3', '1'])
    expect(sortByPath(typed).map((r) => r.id)).toEqual(['3', '1', '2'])
  })

  it('keeps rows with one path in stored order, and leaves the rows it was given alone', () => {
    const rows = [
      { id: '1', name: 'done' },
      { id: '2', name: 'a' },
      { id: '3', name: 'done' },
    ]
    expect(sortByPath(rows).map((r) => r.id)).toEqual(['2', '1', '3'])
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3'])
  })

  it('remembers an order only while it is still the order a fresh sort gives', () => {
    // A fixed seed, so a failure is the same failure on the next run.
    let seed = 7
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    const segments = ['a', 'b', 'item-2', 'item-10', 'z']
    const path = () =>
      Array.from({ length: 1 + random(3) }, () => segments[random(segments.length)]).join('.')

    let next = 0
    let rows = Array.from({ length: 12 }, () => ({ id: `r${next++}`, name: path() }))
    let held = null as { id: string; name: string } | null
    const sort = pathSorter<(typeof rows)[number]>()

    for (let step = 0; step < 400; step++) {
      const pick = rows[random(rows.length)]
      switch (random(5)) {
        case 0: // hold: the person starts typing in a row
          if (pick !== undefined && held?.id !== pick.id) held = { id: pick.id, name: pick.name }
          break
        case 1: {
          // type: in the held row, or a rename the page did not hold
          const id = held?.id ?? pick?.id
          const name = path()
          rows = rows.map((row) => (row.id === id ? { ...row, name } : row))
          break
        }
        case 2: // release: the edit is committed
          held = null
          break
        case 3: // add
          rows = [...rows, { id: `r${next++}`, name: path() }]
          break
        case 4: // remove
          if (pick !== undefined) rows = rows.filter((row) => row.id !== pick.id)
          break
      }
      expect(sort(rows, held).map((row) => row.id)).toEqual(
        sortByPath(rows, held).map((row) => row.id),
      )
    }
  })
})

describe('the prefill (spec §6.2)', () => {
  const none = new Set<string>()
  it('1: splits on / and drops a leading _singletons', () => {
    expect(suggestFieldPath('errors/card-declined', none)).toBe('errors.card-declined')
    expect(suggestFieldPath('_singletons/settings', none)).toBe('settings')
    expect(suggestFieldPath('hero', none)).toBe('hero')
  })

  it('2–3: turns a dot inside a segment into a dash and joins with dots', () => {
    expect(suggestFieldPath('api/v1.2/title', none)).toBe('api.v1-2.title')
    expect(suggestFieldPath('errors/404', none)).toBe('errors.404')
  })

  it('4: folds past 8 levels, and past 256 characters keeps the last segment, cut', () => {
    expect(suggestFieldPath('a/b/c/d/e/f/g/h/i/j', none)).toBe('a.b.c.d.e.f.g.h-i-j')
    expect(suggestFieldPath(`${'a'.repeat(200)}/${'b'.repeat(100)}`, none)).toBe('b'.repeat(100))
    expect(suggestFieldPath(`${'a'.repeat(200)}/${'b'.repeat(300)}`, none)).toBe('b'.repeat(256))
    const ten = 'abcdefghij'.split('').map((c) => c.repeat(40))
    expect(suggestFieldPath(ten.join('/'), none)).toBe(ten.slice(7).join('-')) // the folded last segment, 122 long
  })

  it('5: suffixes the last segment while taken, inside 256', () => {
    expect(suggestFieldPath('common/done', new Set(['common.done']))).toBe('common.done-2')
    expect(suggestFieldPath('common/done', new Set(['common.done', 'common.done-2']))).toBe(
      'common.done-3',
    )
    const full = 'b'.repeat(256)
    expect(suggestFieldPath(`x/${full}`, new Set([full]))).toBe(`${'b'.repeat(254)}-2`)
  })

  it('suffixes the last segment alone when its groups leave no room', () => {
    const key = `${'a'.repeat(254)}/b`
    const full = suggestFieldPath(key, none)
    expect(full).toHaveLength(256)
    const next = suggestFieldPath(key, new Set([full]))
    expect(next).toBe('b-2')
    expect(pathGrammarProblem(next)).toBeNull()
    expect(suggestFieldPath(key, new Set([full, 'b-2']))).toBe('b-3')
  })
  it('does not rename past a leaf/group clash — only an exact path is taken', () => {
    expect(suggestFieldPath('errors', new Set(['errors.card-declined']))).toBe('errors')
  })

  it('always suggests a path the grammar accepts', () => {
    for (const key of [
      'errors/card-declined',
      '_singletons/site',
      'a/1-2-3',
      'v1.2/x',
      `x/${'9'.repeat(300)}`,
      'a/b/c/d/e/f/g/h/i/j/k/l',
    ])
      expect(pathGrammarProblem(suggestFieldPath(key, none))).toBeNull()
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
