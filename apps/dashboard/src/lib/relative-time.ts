/**
 * How long ago, in words.
 *
 * A version list is read for its order and its recency — "who changed this, and
 * how recently" — and an ISO timestamp answers neither at a glance. The exact
 * instant is still worth keeping, so a caller pairs this with a `<time>` whose
 * `dateTime` and `title` carry the full date for anybody who needs it.
 *
 * `Intl.RelativeTimeFormat` rather than a table of English strings: it is in
 * every runtime we target, it declines the plural for us, and it is one fewer
 * dependency than the alternative.
 */
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Largest first — the first unit the gap covers is the one that gets used, so
 * three days is "3 days ago" rather than "72 hours ago".
 *
 * Months and years are the calendar's averages rather than its rules. A person
 * reading "3 months ago" is placing a change roughly, not counting to it, and
 * the exact date is on the same row for when they are not.
 */
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * DAY],
  ['month', 30 * DAY],
  ['week', 7 * DAY],
  ['day', DAY],
  ['hour', HOUR],
  ['minute', MINUTE],
]

const format = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

/** Anything under a minute, in both directions. */
export const JUST_NOW = 'just now'

/**
 * `iso` relative to `now`, which defaults to the clock and is passed in by
 * tests so a rendered date never depends on when the suite runs.
 *
 * A timestamp that will not parse is handed back untouched: the alternative is
 * printing "56 years ago" from a `NaN` somewhere upstream, which is a confident
 * lie where the raw string is at least visibly wrong.
 */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return iso

  const difference = then - now.getTime()
  for (const [unit, size] of UNITS) {
    // Truncated towards zero, never rounded: 23 hours is not a day, and a
    // list that said "1 day ago" about this afternoon would put a change in
    // the wrong day. The `>= size` guard above is what keeps the count from
    // ever being zero.
    if (Math.abs(difference) >= size) return format.format(Math.trunc(difference / size), unit)
  }
  return JUST_NOW
}
