import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MAX_LAKE_FIELDS, pathProblems, pathSorter } from '@/lib/lakes'

/**
 * What a keystroke in a lake of 10 000 fields costs the page: the rows put in
 * order again (`pathSorter`) and every path checked against every other
 * (`pathProblems`), both on every keystroke.
 *
 * A file of its own, as `test/markdown/speed.test.ts` is, and for its reasons:
 * a time measured beside five tests that each draw a lake of 10 000 rows is a
 * time of whatever they left the worker doing. `beforeAll` runs both once on a
 * lake of the same shape, outside anything timed, so V8 has specialised the
 * code before it is measured — the state the page is in from the second
 * keystroke on. Timed in CPU, not by the clock, so the other test files
 * running beside this one on a small CI runner are not counted.
 *
 * A time alone guards little here: taken out together the two optimisations
 * cost about 40 ms more, one alone less than that, and a bound loose enough
 * for CI can pass either loss on its own. So each is
 * also asserted by what it does rather than how long it takes — neither makes
 * a single comparison of two paths on the keystroke measured. Every path
 * comparison goes through one `Intl.Collator`'s `compare`, read off the
 * prototype on each call, so a spy on that getter counts them without the
 * module exposing anything for the test.
 */

const rows = Array.from({ length: MAX_LAKE_FIELDS }, (_, i) => ({
  id: `field-${i}`,
  name: `section-${i % 40}.group-${i % 7}.item-${i}`,
  key: `copies/item-${i}`,
}))
type Row = (typeof rows)[number]
const held = { id: 'field-5', name: rows[5].name }
/** A keystroke in the held row: the rows again, that one renamed. */
const typed = rows.map((row) => (row.id === held.id ? { ...row, name: `${row.name}x` } : row))

beforeAll(() => {
  const warm = pathSorter<Row>()
  warm(rows, held)
  warm(typed, held)
  pathProblems(typed.map((row) => row.name))
})

/** How many times two path segments are compared while `run` runs. */
function comparisons(run: () => void): number {
  const getter = Object.getOwnPropertyDescriptor(Intl.Collator.prototype, 'compare')?.get
  if (getter === undefined) throw new Error('Intl.Collator#compare is not a getter here')
  let count = 0
  const spy = vi.spyOn(Intl.Collator.prototype, 'compare', 'get').mockImplementation(function (
    this: Intl.Collator,
  ) {
    const compare = getter.call(this) as (a: string, b: string) => number
    return (a: string, b: string) => {
      count++
      return compare(a, b)
    }
  })
  try {
    run()
  } finally {
    spy.mockRestore()
  }
  return count
}

describe('a keystroke in a lake of 10 000 fields', () => {
  it('keeps the order it had while a row is held, without sorting again', () => {
    const sort = pathSorter<Row>()
    // The first call sorts, which is a great many comparisons: the spy sees them.
    expect(comparisons(() => sort(rows, held))).toBeGreaterThan(MAX_LAKE_FIELDS)

    let sorted: Row[] = []
    expect(comparisons(() => (sorted = sort(typed, held)))).toBe(0)
    expect(sorted[0].id).toBe('field-0')
    expect(sorted.find((row) => row.id === held.id)?.name).toBe(`${held.name}x`)
  })

  it('checks paths that do not clash without comparing any two of them', () => {
    let problems: (string | null)[] = []
    expect(comparisons(() => (problems = pathProblems(typed.map((row) => row.name))))).toBe(0)
    expect(problems.every((problem) => problem === null)).toBe(true)
  })

  it('does both in time for a keystroke', () => {
    const sort = pathSorter<Row>()
    sort(rows, held)
    const names = typed.map((row) => row.name)

    const started = process.cpuUsage()
    sort(typed, held)
    pathProblems(names)
    const spent = process.cpuUsage(started)
    const took = (spent.user + spent.system) / 1000

    // Measured warm at 6.5–8 ms, and 46–51 ms with both optimisations taken
    // out. The assertions above, not this bound, are what fail either
    // optimisation lost on its own; this one only catches a keystroke grown
    // by an order of magnitude, with room for a slow or busy CI machine and a
    // collection in the middle of it.
    // Ten times wider on a shared CI runner, as `test/markdown/speed.test.ts` is.
    expect(took).toBeLessThan(process.env.CI ? 1500 : 150)
  })
})
