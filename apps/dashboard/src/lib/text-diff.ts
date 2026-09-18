/** One line of a comparison, and which side of it the line belongs to. */
export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }

/**
 * Past this many lines on either side the comparison stops being drawn and
 * starts being computed: the walk below is quadratic in lines, which is nothing
 * for a document and a hung tab for a dump somebody pasted into one.
 */
export const DIFF_LINE_LIMIT = 2000

/**
 * What changed between two texts, line by line.
 *
 * The longest common subsequence over lines, by dynamic programming — so a line
 * that only moved reads as one removal and one addition rather than as a rewrite
 * of everything after it. Written here rather than taken from a library because
 * it is thirty lines and a dependency is for ever.
 *
 * Over the limit it gives up honestly: one side removed whole and the other
 * added whole, which still puts both texts on the screen.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  if (a.length > DIFF_LINE_LIMIT || b.length > DIFF_LINE_LIMIT) {
    return [
      ...a.map((text) => ({ kind: 'removed' as const, text })),
      ...b.map((text) => ({ kind: 'added' as const, text })),
    ]
  }

  // `lcs[i][j]` is the length of the longest common subsequence of `a[i..]` and
  // `b[j..]`, filled from the end so the walk below can read it forwards.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  )
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      // The tie goes to the removal, so a line that is both gone from one place
      // and back in another reads as "taken from here, put there".
      out.push({ kind: 'removed', text: a[i] })
      i++
    } else {
      out.push({ kind: 'added', text: b[j] })
      j++
    }
  }
  while (i < a.length) out.push({ kind: 'removed', text: a[i++] })
  while (j < b.length) out.push({ kind: 'added', text: b[j++] })
  return out
}
