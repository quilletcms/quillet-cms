import { useId, useMemo, useState } from 'react'
import { cn } from 'cn'
import { ChevronsUpDown, X } from 'lucide-react'
import { useAllDocuments } from '@/api/hooks/documents'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import type { FieldWiring } from '@/components/form/field'

/** What `x-quillet.ref` says when any document at all will do. */
const ANY = '*'

/** What the list says instead of options, in the three states that have none. */
export const LOADING = 'Loading documents…'
export const FAILED = 'Could not load documents.'
export const NO_MATCH = 'No documents match.'

/** One document somebody could point at. */
interface Candidate {
  key: string
  /** The document's own title, or `''` when it has none: then the key is it. */
  title: string
  /** Whether that title came from the default locale, which settles ties. */
  pinned: boolean
}

/** What an option shows as its first line. */
function nameOf(candidate: Candidate): string {
  return candidate.title || candidate.key
}

interface RefPickerProps {
  slug: string
  env: string
  /** The project's default locale, which is the one a title is read from. */
  defaultLocale: string
  /** The document being edited, which is the one document it may not point at. */
  documentKey: string
  /** The schema the target must answer to, or `*` for any document at all. */
  target: string
  /** The field's label, so Clear can say which reference it clears. */
  label: string
  /** The key the property points at, or `''` when it points nowhere. */
  value: string
  onPick: (key: string) => void
  /** Takes the property off the document entirely. */
  onClear: () => void
  wiring: FieldWiring
  required?: boolean
}

/**
 * Which document a reference points at, chosen from the ones that fit.
 *
 * A combobox rather than a select (spec §9.4): an environment has as many
 * documents as a site has pages, and a list you cannot type into stops being
 * usable somewhere around thirty. It is built by hand rather than out of
 * `ui/command.tsx` for two reasons — cmdk pins `aria-expanded` to `true` on its
 * input, which is a lie on a closed combobox and the one attribute the pattern
 * turns on, and its matching is fuzzy where a key is something people type
 * exactly.
 *
 * The candidates are the whole environment filtered down to what a reference
 * can actually resolve: json documents, never a folder's `_index` or a schema,
 * and — unless the property takes anything — only those bound to the schema it
 * names. Filtering here rather than asking the API for it, because the listing
 * is the same one the tree already holds and a reference picker should not cost
 * a round trip per keystroke.
 */
export function RefPicker({
  slug,
  env,
  defaultLocale,
  documentKey,
  target,
  label,
  value,
  onPick,
  onClear,
  wiring,
  required,
}: RefPickerProps) {
  const documents = useAllDocuments(slug, env, '')
  const baseId = useId()
  const listId = `${baseId}-listbox`
  const hintId = `${baseId}-hint`
  const [open, setOpen] = useState(false)
  /**
   * What has been typed, or `null` for "nothing yet": the box then shows the
   * document that is chosen. One state rather than two, so closing the list
   * always puts the chosen document back — a half-typed search left behind in
   * the box would read as the value.
   */
  const [typed, setTyped] = useState<string | null>(null)
  /**
   * Which option the keyboard is on, or `null` for none — which is where an
   * opened list starts.
   *
   * Manual selection, which is what a combobox with `aria-autocomplete="list"`
   * and no inline completion declares: nothing is highlighted until somebody
   * arrows to it, and Enter before then belongs to the form rather than to a
   * document nobody chose.
   */
  const [active, setActive] = useState<number | null>(null)

  const candidates = useMemo(() => {
    const byKey = new Map<string, Candidate>()
    for (const item of documents.items) {
      if (item.type !== 'json') continue
      // Neither holds content a reference could resolve: an `_index` is a
      // folder's settings and a `_schemas/…` body is a rule.
      if (isIndexKey(item.key) || isSchemaKey(item.key)) continue
      if (target !== ANY && item.effectiveSchema !== target) continue
      // A body that pointed at itself would be inlined into itself until
      // delivery ran out of depth — the API cuts the cycle and does not refuse
      // it, so the offer is what has to stop.
      if (item.key === documentKey) continue
      // The listing is one row per locale and this is a list of documents: a
      // reference names no locale, so the same key must not be offered twice.
      // The name shown is the default locale's title where there is one — the
      // same document called `Hero` in English and `Held` in German is offered
      // under the name the project is written in — and any other locale's only
      // for a document that has not been titled there.
      const pinned = item.locale === defaultLocale
      const held = byKey.get(item.key)
      if (held === undefined) {
        byKey.set(item.key, { key: item.key, title: item.title ?? '', pinned })
        continue
      }
      if (held.pinned) continue
      // Pinned only by a title: the default locale having no title of its own
      // is exactly when another locale's is worth showing.
      if (pinned && item.title) {
        held.title = item.title
        held.pinned = true
      } else if (held.title === '' && item.title) held.title = item.title
    }
    return [...byKey.values()]
  }, [documents.items, defaultLocale, documentKey, target])

  const chosen = candidates.find((candidate) => candidate.key === value) ?? null
  const text = typed ?? (chosen === null ? value : nameOf(chosen))

  const matches = useMemo(() => {
    const needle = (typed ?? '').trim().toLowerCase()
    if (needle === '') return candidates
    return candidates.filter(
      (candidate) =>
        candidate.key.toLowerCase().includes(needle) ||
        candidate.title.toLowerCase().includes(needle),
    )
  }, [candidates, typed])

  // Open with nothing to offer is not expanded: there is no list to point
  // `aria-controls` at, and saying otherwise would announce a listbox that is
  // not there. The panel below still says why it is empty.
  const expanded = open && matches.length > 0
  const at = active === null ? null : Math.min(active, matches.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function close() {
    setOpen(false)
    setTyped(null)
    setActive(null)
  }

  function choose(candidate: Candidate) {
    onPick(candidate.key)
    close()
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      // The first arrow lands on an end of the list rather than stepping from
      // an option nobody was on: Down on the first, Up on the last.
      if (at === null) {
        setActive(event.key === 'ArrowDown' ? 0 : matches.length - 1)
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(Math.max(0, Math.min(matches.length - 1, at + step)))
      return
    }
    if (event.key === 'Enter' && expanded && at !== null) {
      // Only with an option under the keyboard: Enter in a box somebody has
      // merely tabbed into belongs to the form, and a picker that took it would
      // write whichever document happened to sort first.
      event.preventDefault()
      const candidate = matches[at]
      if (candidate) choose(candidate)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  // Only once the listing has an answer: a key that is merely still loading,
  // or one the request never arrived for, is not a key that is missing.
  const missing = value !== '' && chosen === null && !documents.isPending && !documents.isError
  // What the popup has to say about itself, and nothing when it has a list to
  // show instead.
  const announcement = !open
    ? ''
    : documents.isPending
      ? LOADING
      : documents.isError
        ? FAILED
        : matches.length === 0
          ? NO_MATCH
          : ''
  const describedBy =
    [wiring['aria-describedby'], missing ? hintId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className="relative flex flex-col gap-1">
      <div className="flex items-center gap-1">
        {/* A box that says what it is. With nothing chosen this was a bare
            input: no placeholder, no icon, no chevron — nothing on screen to
            say a list would open, so the one control that points a document at
            another read as a text field somebody was expected to know the key
            for. The chevron is decorative and cannot be clicked: the input
            already opens the list on focus and on click, and a second target
            in the tab order would be a control the combobox pattern does not
            have. */}
        <div className="relative flex-1">
          <Input
            {...wiring}
            className="w-full pr-8"
            placeholder="Search by title or key"
            role="combobox"
            // Extended rather than replaced: the help and the error the field
            // layout wired up still apply, and the hint below is the third thing
            // said about this control — the only one that explains why the box is
            // holding a key instead of a document's name.
            aria-describedby={describedBy}
            aria-expanded={expanded}
            // Only while the list is there to be controlled: it is rendered for
            // an open popup with matches in it, and an IDREF pointing at nothing
            // is a promise to a screen reader that cannot be kept.
            aria-controls={expanded ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={expanded && at !== null ? optionId(at) : undefined}
            aria-required={required || undefined}
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setTyped(event.target.value)
              setOpen(true)
              // Typing is aiming: the best match is the one Enter should take.
              setActive(0)
            }}
            onFocus={() => setOpen(true)}
            // And on a click too: after Escape the box still has focus, and a
            // person clicking the thing they just closed means to open it again.
            onClick={() => setOpen(true)}
            // A click on an option would otherwise blur the box first and close
            // the list out from under the pointer — see `onMouseDown` below.
            onBlur={close}
            onKeyDown={onKeyDown}
          />
          <ChevronsUpDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </div>
        {value === '' ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Clear ${label}`}
            onClick={() => {
              onClear()
              close()
            }}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* Mounted with the field and filled when there is something to say —
          never mounted with its message already in it, which is a region a
          screen reader has no change to notice. Visually hidden because the
          same sentence is drawn in the popup below, where somebody looking at
          the screen is already looking. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {missing ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {target === ANY
            ? 'This document was not found.'
            : `This document was not found or does not use the ${target} schema.`}
        </p>
      ) : null}

      {open ? (
        <div className="absolute top-full right-0 left-0 z-20 mt-1 rounded-md border bg-popover p-1 shadow-md">
          {/* The same sentence, drawn rather than announced: the live region
              above is the one a screen reader reads, and two of them would say
              everything twice. Said here and nowhere else — the field still
              holds its value, and a banner would make a failed listing look
              like a failed document. */}
          <p aria-hidden="true" className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">
            {announcement}
          </p>
          {documents.isPending || documents.isError || matches.length === 0 ? null : (
            <ul id={listId} role="listbox" aria-label={label} className="max-h-60 overflow-y-auto">
              {matches.map((candidate, index) => (
                <li
                  key={candidate.key}
                  id={optionId(index)}
                  role="option"
                  aria-selected={candidate.key === value}
                  className={cn(
                    'cursor-default rounded-sm px-2 py-1.5',
                    index === at && 'bg-muted',
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(candidate)}
                >
                  <span className="block truncate text-sm">{nameOf(candidate)}</span>
                  {/* Full contrast on the active row: muted grey on the muted
                      highlight is 4.34:1, which is under the bar at this size.
                      The same trade `ui/command.tsx` makes for its own items. */}
                  <span
                    className={cn(
                      'block truncate font-mono text-xs',
                      index === at ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {candidate.key}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
