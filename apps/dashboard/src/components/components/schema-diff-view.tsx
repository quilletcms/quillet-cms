import { Fragment, useState } from 'react'
import { readOnlyLabel } from '@/components/editor/content-label'
import { DocumentBody } from '@/components/editor/document-body'
import { serialiseContent } from '@/components/editor/use-document-draft'
import { Button } from '@/components/ui/button'
import type { DiffKind, DiffResult, DiffRow } from '@/lib/schema-diff'

/**
 * The diff, or the two bodies when there is no diff to draw (§6.7).
 *
 * Both, in fact: the JSON is offered under every field diff as **Show JSON**,
 * because a sentence about a change is a summary and somebody about to restore
 * a version wants to read the thing. Read-only CodeMirror, one body above the
 * other rather than side by side: this is drawn inside a sheet, and two panes
 * of about three hundred and fifty pixels are two panes of JSON nobody can
 * read — stacked, each is the full width of the sheet and wraps.
 */
const NOT_A_COMPONENT = 'This version is not a builder component; compare the JSON.'

/** Two versions the walker read and found nothing between (§2.2: order is content). */
const NOTHING_CHANGED = 'Nothing changed in the component.'

/**
 * The word every row is led by, and the word its sentence already starts with.
 *
 * Drawn as a `<strong>` rather than coloured, because colour is never the sole
 * carrier of anything on this dashboard (§9.4) — a removal that was only red
 * would be an addition to anybody who cannot tell the two apart.
 */
const WORDS: Record<DiffKind, string> = {
  added: 'Added',
  removed: 'Removed',
  renamed: 'Renamed',
  changed: 'Changed',
  reordered: 'Reordered',
  settings: 'Settings',
}

interface SchemaDiffViewProps {
  result: DiffResult
  /** The two bodies themselves, for the JSON comparison. */
  older: unknown
  newer: unknown
  /** What the two ends are called — `v1` and `v2` — on the bodies and in the labels. */
  from: string
  to: string
  /** What this comparison is: the name of the list, and of the region around it. */
  label: string
}

export function SchemaDiffView({ result, older, newer, from, to, label }: SchemaDiffViewProps) {
  const [showing, setShowing] = useState(false)
  const bodies = <Bodies older={older} newer={newer} from={from} to={to} />

  if (!result.describable) {
    return (
      <div role="group" aria-label={label} className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{NOT_A_COMPONENT}</p>
        {bodies}
      </div>
    )
  }

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {result.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{NOTHING_CHANGED}</p>
      ) : (
        <DiffRows rows={result.rows} label={label} />
      )}
      <div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={showing}
          onClick={() => setShowing((was) => !was)}
        >
          {showing ? 'Hide JSON' : 'Show JSON'}
        </Button>
      </div>
      {showing ? bodies : null}
    </div>
  )
}

/**
 * The rows, with a group's own rows in a list inside its row.
 *
 * Nested markup rather than an indent made of padding: the structure is the
 * fact — these changes are *inside* `address` — and a screen reader walking a
 * list is told so by the list, where a left margin says nothing at all.
 */
function DiffRows({ rows, label }: { rows: DiffRow[]; label?: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-1 text-sm">
      {rows.map((row, at) => (
        <li key={`${row.kind}:${row.name ?? at}`}>
          <Sentence row={row} />
          {row.rows === undefined ? null : (
            <div className="mt-1 ml-1 border-l pl-3">
              <DiffRows rows={row.rows} />
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * One row's sentence: the word it happened, then the rest of it.
 *
 * The names the sentence quotes are in backticks in the text — which is the
 * one string the tests and §6.7's table pin — and become `<code>` here, for
 * the same reason the word becomes a `<strong>`: the markup is the rendering
 * of the sentence, not an addition to it.
 */
function Sentence({ row }: { row: DiffRow }) {
  const word = WORDS[row.kind]
  return (
    <p>
      <strong className="font-medium">{word}</strong>
      {row.text
        .slice(word.length)
        .split('`')
        .map((part, at) => (
          <Fragment key={at}>
            {at % 2 === 0 ? part : <code className="font-mono text-[0.9em]">{part}</code>}
          </Fragment>
        ))}
    </p>
  )
}

/** The two bodies, read-only, one above the other. */
function Bodies({
  older,
  newer,
  from,
  to,
}: {
  older: unknown
  newer: unknown
  from: string
  to: string
}) {
  return (
    <div className="flex flex-col gap-3">
      <Body label={from} content={older} />
      <Body label={to} content={newer} />
    </div>
  )
}

function Body({ label, content }: { label: string; content: unknown }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground tabular-nums">{label}</p>
      {/* A height of its own: the editor fills its parent, and a parent that
          grew with the document would put a thousand lines of JSON inside a
          sheet somebody is trying to scroll. */}
      <div className="flex h-56 flex-col">
        <DocumentBody
          type="json"
          value={serialiseContent('json', content)}
          readOnly
          label={readOnlyLabel(label)}
        />
      </div>
    </div>
  )
}
