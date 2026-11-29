import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MAX_LAKE_FIELDS, pathProblems, pathSorter } from '@/lib/lakes'
import { wholeOverPieces } from '../cost'

/**
 * What a keystroke in a lake of 10 000 fields costs the page: the rows put in
 * order again (`pathSorter`) and every path checked against every other
 * (`pathProblems`), both on every keystroke.
 *
 * Each of the two optimisations is asserted by what it does rather than by
 * how long it takes — neither makes a single comparison of two paths on the
 * keystroke measured. Taken out together they cost about 40 ms more, one alone
 * less than that, which no bound on a time could tell from a busy CI runner.
 * Every path comparison goes through one `Intl.Collator`'s `compare`, read off
 * the prototype on each call, so a spy on that getter counts them without the
 * module exposing anything for the test.
 *
 * What the counts cannot see is a scan of every path against every other that
 * compares them some other way. That is asked as a ratio rather than a time,
 * as `test/markdown/speed.test.ts` asks it and for its reasons (`test/cost.ts`):
 * the 10 000 rows as one lake against the same rows as sixteen small lakes,
 * measured side by side, so the machine's speed is in both halves. Measured,
 * idle and beside fourteen CPU burners, the one lake costs 0.8–1.3 times the
 * sixteen; with a scan of every path against every other put into
 * `pathProblems`, 13 times. `beforeAll` runs both once on a
 * lake of the same shape, outside anything measured, so V8 has specialised
 * the code first — the state the page is in from the second keystroke on.
 */

const rowsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `field-${i}`,
    name: `section-${i % 40}.group-${i % 7}.item-${i}`,
    key: `copies/item-${i}`,
  }))
const rows = rowsOf(MAX_LAKE_FIELDS)
type Row = (typeof rows)[number]
const held = { id: 'field-5', name: rows[5].name }
/** A keystroke in the held row: the rows again, that one renamed. */
const typing = (lake: Row[]) =>
  lake.map((row) => (row.id === held.id ? { ...row, name: `${row.name}x` } : row))
const typed = typing(rows)

/** How many small lakes hold the rows of one large one. */
const PIECES = 16

/** A lake of `count` rows, sorted once, with a keystroke ready for it. */
function lakeOf(count: number) {
  const lake = rowsOf(count)
  const sort = pathSorter<Row>()
  sort(lake, held)
  const next = typing(lake)
  return { sort, next, names: next.map((row) => row.name) }
}

/** What the page does with one keystroke in `lake`. */
function keystroke(lake: ReturnType<typeof lakeOf>) {
  lake.sort(lake.next, held)
  pathProblems(lake.names)
}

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

  it('costs no more per row in a lake of 10 000 than in a small one', async () => {
    // The same 10 000 rows, as one lake and as sixteen lakes of 625: linear
    // work costs the same either way, or less in the one lake, which pays the
    // fixed costs once; a scan of every path against every other costs
    // sixteen times as much in it.
    const large = lakeOf(MAX_LAKE_FIELDS)
    const small = lakeOf(MAX_LAKE_FIELDS / PIECES)
    const ratio = await wholeOverPieces(
      () => keystroke(large),
      () => keystroke(small),
      PIECES,
    )
    expect(ratio).toBeLessThan(4)
    // A fraction of a second when linear, and a minute when it is not: the
    // test is to fail on the ratio, not on vitest's five seconds.
  }, 120_000)
})
