import { lakeObject, lakeTree } from '../src/documents/lake-tree'

describe('lake tree', () => {
  const build = (leaves: [string, unknown][]) => lakeObject(lakeTree(leaves))

  it('nests each path by its segments, a group where its first path appears', () => {
    const tree = build([
      ['errors.card-declined', 'Declined'],
      ['done', 'Done'],
      ['errors.expired', null],
      ['page.home.title', 'Home'],
    ])
    expect(JSON.stringify(tree)).toBe(
      '{"errors":{"card-declined":"Declined","expired":null},"done":"Done","page":{"home":{"title":"Home"}}}',
    )
  })

  it('builds a flat list into the same object, in the same order', () => {
    const tree = build([
      ['done', 'Done'],
      ['cardDeclined', 'Declined'],
      ['expired', null],
    ])
    expect(JSON.stringify(tree)).toBe('{"done":"Done","cardDeclined":"Declined","expired":null}')
  })

  it('treats constructor, toString and hasOwnProperty as ordinary names', () => {
    const tree = build([
      ['constructor', 'C'],
      ['labels.toString', 'T'],
      ['labels.hasOwnProperty', 'H'],
    ])
    expect(JSON.stringify(tree)).toBe(
      '{"constructor":"C","labels":{"toString":"T","hasOwnProperty":"H"}}',
    )
    expect(Object.getPrototypeOf(tree)).toBe(Object.prototype)
  })

  it('keeps a json leaf as its value and never merges it with a group', () => {
    const hero = { title: 'Hi' }
    expect(build([['hero', hero]]).hero).toBe(hero)
  })

  it('skips a path that would sit inside a leaf or turn a leaf into a group, without throwing', () => {
    expect(
      build([
        ['a', 'x'],
        ['a.b', 'y'],
      ]),
    ).toEqual({ a: 'x' })
    expect(
      build([
        ['a.b', 'y'],
        ['a', 'x'],
      ]),
    ).toEqual({ a: { b: 'y' } })
  })

  it('never sets a prototype, even for __proto__', () => {
    const tree = build([['__proto__', 'x']])
    expect(Object.hasOwn(tree, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(tree)).toBe(Object.prototype)
  })
})
