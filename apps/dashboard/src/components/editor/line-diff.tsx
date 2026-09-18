import { useMemo } from 'react'
import { cn } from 'cn'
import { diffLines, type DiffLine } from '@/lib/text-diff'

/** How many unchanged lines stay on each side of a change, for bearings. */
const CONTEXT = 2

/** A run of unchanged lines that is not drawn, and how many it stands for. */
type Gap = { kind: 'gap'; hidden: number }

type Row = DiffLine | Gap

/** The marker beside each line — decoration, because the word below says it. */
const MARKERS: Record<DiffLine['kind'], string> = { same: ' ', added: '+', removed: '−' }

/** What is announced instead of the marker, since a glyph is not a word. */
const WORDS: Record<DiffLine['kind'], string> = {
  same: '',
  added: 'Added: ',
  removed: 'Removed: ',
}

const TONES: Record<DiffLine['kind'], string | undefined> = {
  same: undefined,
  added: 'bg-primary/10',
  removed: 'bg-destructive/10',
}

/**
 * The lines worth drawing: every change, a little unchanged text around each
 * one, and a count in place of the rest.
 *
 * A document is mostly the part nobody touched, and scrolling through it to
 * find the two lines that moved is the opposite of a comparison.
 */
function condense(lines: DiffLine[]): Row[] {
  const out: Row[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].kind !== 'same') {
      out.push(lines[i])
      i++
      continue
    }
    let end = i
    while (end < lines.length && lines[end].kind === 'same') end++
    const run = lines.slice(i, end)
    // No context is kept on the far side of the text: there is no change out
    // there to take bearings from.
    const head = i === 0 ? 0 : CONTEXT
    const tail = end === lines.length ? 0 : CONTEXT
    if (run.length <= head + tail) {
      out.push(...run)
    } else {
      out.push(...run.slice(0, head))
      out.push({ kind: 'gap', hidden: run.length - head - tail })
      if (tail > 0) out.push(...run.slice(run.length - tail))
    }
    i = end
  }
  return out
}

interface LineDiffProps {
  before: string
  after: string
  /** What the list is called — "Their changes", "Your changes". */
  label: string
}

/**
 * Two texts, one above and one below, as the lines between them.
 *
 * A list rather than a pair of panes: the question a person opens this with is
 * "what is different", and two walls of text side by side leave them to find
 * out for themselves. Each line says in a word whether it was added or removed,
 * because a red row and a green row are the same row to a good number of the
 * people reading (spec §9.4).
 */
export function LineDiff({ before, after, label }: LineDiffProps) {
  const rows = useMemo(() => {
    const lines = diffLines(before, after)
    return lines.some((line) => line.kind !== 'same') ? condense(lines) : null
  }, [before, after])

  return (
    <ol aria-label={label} className="overflow-x-auto rounded-md border font-mono text-xs">
      {rows === null ? (
        <li className="px-2 py-1 font-sans text-muted-foreground">No changes.</li>
      ) : (
        rows.map((row, index) =>
          row.kind === 'gap' ? (
            <li
              key={index}
              className="border-y bg-muted/40 px-2 py-1 font-sans text-muted-foreground"
            >
              … {row.hidden} unchanged {row.hidden === 1 ? 'line' : 'lines'} …
            </li>
          ) : (
            <li key={index} className={cn('flex gap-2 px-2 py-0.5', TONES[row.kind])}>
              <span aria-hidden="true" className="shrink-0 select-none text-muted-foreground">
                {MARKERS[row.kind]}
              </span>
              {row.kind === 'same' ? null : <span className="sr-only">{WORDS[row.kind]}</span>}
              <span className="whitespace-pre-wrap">{row.text}</span>
            </li>
          ),
        )
      )}
    </ol>
  )
}
