import { useDeferredValue, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { Blocks } from 'lucide-react'
import { useSchemas } from '@/api/hooks/schemas'
import { useDocumentSchema } from '@/components/editor/use-document-schema'
import { componentLabel } from '@/lib/components'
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
  /**
   * Handed the chosen component and the closure its seed needs, once the
   * dialog is gone. The caller writes the block and takes focus with it.
   */
  onInsertBlock: (name: string, schemas: Record<string, unknown>) => void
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
  onInsertBlock,
}: InsertComponentButtonProps) {
  const [open, setOpen] = useState(false)
  // Not state: what it holds is read once, by the close, and a render in
  // between would be a render for nothing.
  const chosen = useRef<Chosen | null>(null)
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
            const taken = chosen.current
            // Cleared either way, so a dialog opened again and abandoned cannot
            // insert what somebody chose the time before.
            chosen.current = null
            if (taken !== null) {
              // The person was typing when they came here, and the editor takes
              // focus with the text it writes.
              event.preventDefault()
              if (taken.kind === 'reference') onInsert(taken.key)
              else onInsertBlock(taken.name, taken.schemas)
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
            <DialogTitle>Insert a component</DialogTitle>
            {/* Said by the panel rather than here, because the two modes do
                different things and one sentence covering both would describe
                neither. */}
            <DialogDescription className="sr-only">
              Insert a component as a block in this document, or a reference to one that exists.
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
              onChoose={(taken) => {
                chosen.current = taken
                setOpen(false)
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** What a choice carries out of the dialog, whichever mode made it. */
type Chosen =
  | { kind: 'reference'; key: string }
  | { kind: 'block'; name: string; schemas: Record<string, unknown> }

/** The two ways in, and what each is called (spec §2.2). */
const MODES = [
  { value: 'block', label: 'New block' },
  { value: 'reference', label: 'Reference' },
] as const

type Mode = (typeof MODES)[number]['value']

interface PickerBodyProps {
  slug: string
  env: string
  defaultLocale: string
  documentKey: string
  onChoose: (taken: Chosen) => void
}

/**
 * Two ways to put a component in a body, as a tablist over two panels.
 *
 * A block is the component itself, here, in this document; a reference points
 * at an instance that lives elsewhere and delivery inlines. Both shapes already
 * existed and neither was reachable from the JSON view — the form view has "Add
 * block" on a block list and a picker on a reference field, and a document with
 * no schema has no form.
 *
 * New block opens first, and the choice is not remembered. It is the mode that
 * works with nothing set up, which is the state a project whose components have
 * no instances is in; and a dialog that behaves differently for two people
 * looking at the same screen is worse than one that is predictable.
 */
function PickerBody({ slug, env, defaultLocale, documentKey, onChoose }: PickerBodyProps) {
  const baseId = useId()
  const [mode, setMode] = useState<Mode>('block')
  const tabId = (value: Mode) => `${baseId}-${value}-tab`
  const panelId = (value: Mode) => `${baseId}-${value}-panel`

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div role="tablist" aria-label="What to insert" className="flex gap-1">
        {MODES.map((entry) => (
          <button
            key={entry.value}
            type="button"
            role="tab"
            id={tabId(entry.value)}
            aria-selected={mode === entry.value}
            aria-controls={panelId(entry.value)}
            // The unselected tab is out of the tab order, which is what a
            // tablist is: one stop, arrows between.
            tabIndex={mode === entry.value ? 0 : -1}
            onClick={() => setMode(entry.value)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
              event.preventDefault()
              setMode(mode === 'block' ? 'reference' : 'block')
            }}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              mode === entry.value
                ? 'bg-muted font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <p className="text-sm text-muted-foreground">
        {mode === 'block'
          ? "The component's fields go in at the cursor, as part of this document."
          : 'A reference goes in at the cursor. Delivery serves the document it points at in its place.'}
      </p>

      {/* Each panel is mounted only while it is the one on show, so the other
          mode's list is not read for a mode nobody opened — and so a reopened
          mode starts fresh rather than on somebody's abandoned search. */}
      <div
        role="tabpanel"
        id={panelId(mode)}
        aria-labelledby={tabId(mode)}
        className="flex min-h-0 flex-col"
      >
        {mode === 'block' ? (
          <BlockPanel
            slug={slug}
            env={env}
            defaultLocale={defaultLocale}
            onChoose={(name, schemas) => onChoose({ kind: 'block', name, schemas })}
          />
        ) : (
          <ReferencePanel
            slug={slug}
            env={env}
            defaultLocale={defaultLocale}
            documentKey={documentKey}
            onChoose={(key) => onChoose({ kind: 'reference', key })}
          />
        )}
      </div>
    </div>
  )
}

interface BlockPanelProps {
  slug: string
  env: string
  defaultLocale: string
  onChoose: (name: string, schemas: Record<string, unknown>) => void
}

/**
 * Every component in the environment, as a list to take one from.
 *
 * The closure the seed needs comes from `useDocumentSchema`, the hook that
 * already walks a component's `$ref` chain for the instance dialog and the
 * library's row menu. A hook rather than a fetch on the click: the walk reads
 * the cache across renders, so one imperative `fetchQuery` would have to
 * reimplement it. Choosing sets `chosen`, the closure arrives, and the dialog
 * closes then — which is also why only the chosen component's body is ever
 * read, however many the environment holds.
 */
function BlockPanel({ slug, env, defaultLocale, onChoose }: BlockPanelProps) {
  const baseId = useId()
  const listId = `${baseId}-components`
  const library = useSchemas(slug, env)
  const items = library.data?.items ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const { schemas, failed } = useDocumentSchema({
    slug,
    env,
    locale: defaultLocale,
    name: chosen,
    enabled: chosen !== null,
  })

  /**
   * Whether the whole closure has landed, not just the body that was chosen.
   *
   * The walk is across renders: `hero`'s body is what *names* `cta`, so `cta`
   * is only asked for once `hero` has arrived. An insert that fired on the
   * chosen body alone would write a block with the embedded field missing —
   * and the API would refuse it for a required property nobody left out.
   *
   * A name that failed counts as settled: the seed cannot have it, the body is
   * written without it, and the schema problems list is where that is said.
   */
  const settled =
    chosen !== null &&
    schemas[chosen] !== undefined &&
    Object.entries(schemas).every(([name, body]) => body !== undefined || failed.includes(name))

  useEffect(() => {
    if (chosen === null || !settled) return
    onChoose(chosen, schemas)
  }, [chosen, settled, schemas, onChoose])

  const [at, setAt] = useState<number | null>(null)
  const active = at === null ? null : Math.min(at, items.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (items.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      if (active === null) setAt(step > 0 ? 0 : items.length - 1)
      else setAt(Math.max(0, Math.min(items.length - 1, active + step)))
      return
    }
    if (event.key === 'Enter' && active !== null) {
      event.preventDefault()
      const item = items[active]
      if (item) setChosen(item.name)
    }
  }

  if (library.isPending) {
    return (
      <ul className="flex flex-col gap-1" aria-hidden="true">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => (
          <li key={index} className="px-2 py-1.5">
            <Skeleton className="h-4 w-40" />
          </li>
        ))}
      </ul>
    )
  }
  if (library.isError) {
    return <ErrorState error={library.error} onRetry={() => void library.refetch()} />
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title="No components yet"
        description="A component is a reusable shape of content; make one on the Components screen."
      />
    )
  }

  return (
    <ul
      id={listId}
      role="listbox"
      aria-label="Components"
      // The same shape the documents list has: one tab stop, arrows to move,
      // Enter to take, and nothing armed until somebody moves.
      tabIndex={0}
      aria-activedescendant={active === null ? undefined : optionId(active)}
      onKeyDown={onKeyDown}
      className="min-h-0 flex-1 overflow-y-auto rounded-md border p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {items.map((item, index) => (
        <li
          key={item.name}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          className={cn(
            'flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1.5',
            index === active && 'bg-muted',
          )}
          onMouseMove={() => setAt(index)}
          onClick={() => setChosen(item.name)}
        >
          <span className="min-w-0 flex-1 truncate text-sm">{componentLabel(item)}</span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.name}</span>
        </li>
      ))}
    </ul>
  )
}

interface ReferencePanelProps {
  slug: string
  env: string
  defaultLocale: string
  documentKey: string
  onChoose: (key: string) => void
}

function ReferencePanel({ slug, env, defaultLocale, documentKey, onChoose }: ReferencePanelProps) {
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
