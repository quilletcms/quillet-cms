import { useDeferredValue, useId, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { Blocks } from 'lucide-react'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  ANY,
  matching,
  nameOf,
  useRefCandidates,
  type Candidate,
} from '@/components/schema-form/ref-candidates'

/** As many rows as the dialog shows without becoming a page of its own. */
const SKELETON_ROWS = 6

interface InsertComponentButtonProps {
  slug: string
  env: string
  defaultLocale: string
  /** The document being edited: the one document it may not point at. */
  documentKey: string
  /**
   * Handed the chosen document's key once the dialog is gone; the caller writes
   * the reference into the text and takes focus with it.
   */
  onInsert: (key: string) => void
}

/**
 * The JSON view's way to a component, beside its way to a file.
 *
 * What the caller writes is the reference and only the reference —
 * `{ "$ref": "<key>" }` — because an object carrying a `$ref` *and* a sibling
 * is a body somebody wrote on purpose, and delivery leaves it alone (§4.1).
 * Nothing here checks whether the slot it lands in wants one: the text has no
 * slots, and the schema problems list already places the API's 422 on
 * `content.<path>` if it turns out the shape was wrong for where it was put.
 *
 * The insert waits for the dialog to close rather than happening the moment a
 * document is chosen, for the reason "Insert file…" waits: the editor takes
 * focus with the text it inserts, and a focus scope on its way out would
 * otherwise put the person back on this button — beside the text they were
 * typing in, instead of in it.
 */
export function InsertComponentButton({
  slug,
  env,
  defaultLocale,
  documentKey,
  onInsert,
}: InsertComponentButtonProps) {
  const [open, setOpen] = useState(false)
  // Not state: what it holds is read once, by the close, and a render in
  // between would be a render for nothing.
  const chosen = useRef<string | null>(null)
  /**
   * Whatever had focus when the dialog opened, so it can have it back.
   *
   * The same gap `AssetPicker` fills: Radix hands a closing dialog's focus to
   * its `DialogTrigger`, and this dialog has none — left alone, Escape drops
   * somebody onto `<body>`, which is a lost place in a document they were
   * half-way through editing.
   */
  const opener = useRef<HTMLElement | null>(null)

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Blocks aria-hidden="true" />
        Insert component…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-2xl"
          bodyClassName="flex flex-col overflow-hidden"
          onOpenAutoFocus={() => {
            const focused = document.activeElement
            opener.current = focused instanceof HTMLElement ? focused : null
          }}
          onCloseAutoFocus={(event) => {
            const key = chosen.current
            // Cleared either way, so a dialog opened again and abandoned cannot
            // insert the document somebody chose the time before.
            chosen.current = null
            if (key !== null) {
              // The person was typing when they came here, and the editor takes
              // focus with the text it writes.
              event.preventDefault()
              onInsert(key)
              return
            }
            // Ours rather than Radix's: the handler after this one focuses a
            // trigger that does not exist. Skipped for an opener that has since
            // left the page, where the browser's own answer is the better one.
            if (!opener.current?.isConnected) return
            event.preventDefault()
            opener.current.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Choose a document</DialogTitle>
            <DialogDescription>
              A reference to it goes in at the cursor. Delivery serves the document it points at in
              its place.
            </DialogDescription>
          </DialogHeader>
          {/* Mounted with the dialog, so the listing is not read on a render
              nobody asked for, and so a reopened dialog is a fresh one rather
              than the last search left where somebody abandoned it. */}
          {open ? (
            <PickerBody
              slug={slug}
              env={env}
              defaultLocale={defaultLocale}
              documentKey={documentKey}
              onChoose={(key) => {
                chosen.current = key
                setOpen(false)
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

interface PickerBodyProps {
  slug: string
  env: string
  defaultLocale: string
  documentKey: string
  onChoose: (key: string) => void
}

function PickerBody({ slug, env, defaultLocale, documentKey, onChoose }: PickerBodyProps) {
  const baseId = useId()
  const listId = `${baseId}-listbox`
  const [typed, setTyped] = useState('')
  // The list lags the box rather than the box lagging the typist: filtering a
  // whole environment on every keystroke is the work, and it is not urgent.
  const needle = useDeferredValue(typed)
  const { candidates, isPending, isError, error, refetch } = useRefCandidates({
    slug,
    env,
    defaultLocale,
    documentKey,
    // No target: the text has no schema to ask, the same reason "Insert file…"
    // opens its picker with no `accept`.
    target: ANY,
  })
  const matches = matching(candidates, needle)
  /**
   * Which option is highlighted, or `null` for none.
   *
   * A listbox beside a search box rather than the form field's combobox: this
   * dialog has room for both, which is the shape `AssetPicker` already uses
   * for the same job. A row names one document, so a click takes it and there
   * is nothing for a "Choose" button to confirm.
   */
  const [at, setAt] = useState<number | null>(null)
  const active = at === null ? null : Math.min(at, matches.length - 1)
  const optionId = (index: number) => `${listId}-${index}`
  const searchId = `${baseId}-search`

  function step(by: number) {
    if (matches.length === 0) return
    // The first arrow lands on an end of the list rather than stepping from an
    // option nobody was on.
    if (active === null) {
      setAt(by > 0 ? 0 : matches.length - 1)
      return
    }
    setAt(Math.max(0, Math.min(matches.length - 1, active + by)))
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      step(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setAt(event.key === 'Home' ? 0 : matches.length - 1)
      return
    }
    if (event.key === 'Enter' && active !== null) {
      // Only with an option under the keyboard: a list nobody has moved in is
      // one Enter away from taking whichever document happened to sort first.
      event.preventDefault()
      const candidate = matches[active]
      if (candidate) onChoose(candidate.key)
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={searchId} className="text-xs font-medium text-muted-foreground">
          Search by title or key
        </label>
        <Input
          id={searchId}
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            // A narrowed list starts unarmed again, for the reason an opened
            // one does: the row that moved under the highlight is not the row
            // somebody chose to be on.
            setAt(null)
          }}
        />
      </div>

      {isPending ? (
        <ul className="flex flex-col gap-1" aria-hidden="true">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <li key={index} className="px-2 py-1.5">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="mt-1 h-3 w-32" />
            </li>
          ))}
        </ul>
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : matches.length === 0 ? (
        <EmptyState
          title={candidates.length === 0 ? 'Nothing to reference yet' : 'No documents match'}
          description={
            candidates.length === 0
              ? 'A reference points at another json document; this environment has no other one.'
              : 'Every json document in this environment is offered, except this one.'
          }
        />
      ) : (
        <ul
          id={listId}
          role="listbox"
          aria-label="Documents"
          // The list is the tab stop and names its own active option, the shape
          // the file picker's listbox has: one stop, arrows to move, Enter to
          // take. Nothing is armed until somebody moves — an opened dialog
          // whose first row is already highlighted is one Enter away from a
          // document nobody looked at.
          tabIndex={0}
          aria-activedescendant={active === null ? undefined : optionId(active)}
          onKeyDown={onKeyDown}
          className="min-h-0 flex-1 overflow-y-auto rounded-md border p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {matches.map((candidate, index) => (
            <Row
              key={candidate.key}
              candidate={candidate}
              id={optionId(index)}
              active={index === active}
              onHighlight={() => setAt(index)}
              onChoose={() => onChoose(candidate.key)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function Row({
  candidate,
  id,
  active,
  onHighlight,
  onChoose,
}: {
  candidate: Candidate
  id: string
  active: boolean
  onHighlight: () => void
  onChoose: () => void
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      className={cn(
        'flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1.5',
        active && 'bg-muted',
      )}
      onMouseMove={onHighlight}
      onClick={onChoose}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{nameOf(candidate)}</span>
        {/* Full contrast on the active row: muted grey on the muted highlight
            is 4.34:1, which is under the bar at this size — the trade
            `RefPicker` and `ui/command.tsx` already make for their own rows. */}
        <span
          className={cn(
            'block truncate font-mono text-xs',
            active ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {candidate.key}
        </span>
      </span>
      {/* What makes a row an instance, said rather than filtered for: the
          picker offers every document a reference resolves to, and this is how
          somebody picks the Hero out of them. */}
      {candidate.schema === null ? null : (
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{candidate.schema}</span>
      )}
    </li>
  )
}
