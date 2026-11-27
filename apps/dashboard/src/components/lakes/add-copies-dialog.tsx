import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { matching, nameOf } from '@/components/schema-form/ref-candidates'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { fieldNameProblem, MAX_LAKE_FIELDS, suggestFieldName, type LakeEntry } from '@/lib/lakes'
import { useCopyCandidates } from './copy-candidates'
import type { DraftField } from './use-lake-draft'

/**
 * How many options the list draws. An environment can hold thousands of
 * copies, and a list of checkboxes that long is one nobody scrolls; typing
 * narrows it, and the list says when it is holding some back.
 */
const SHOWN = 100

interface AddCopiesDialogProps {
  slug: string
  env: string
  /** The project's default locale, which is the one a title is read from. */
  defaultLocale: string
  /** The lake's fields as the draft has them now, saved or not. */
  fields: DraftField[]
  open: boolean
  onOpenChange(open: boolean): void
  /** The picks, in the order they were ticked, each with the name it was given. */
  onAdd(entries: LakeEntry[]): void
}

/**
 * Add copies (design §8.2): copies from any folder, ticked into one batch,
 * each becoming a field whose name is suggested from its key and can be
 * changed before it is added.
 *
 * The picks go to the page's draft, not to the API — a lake is saved whole,
 * by the page's Save, like any other edit to it.
 */
export function AddCopiesDialog({ open, onOpenChange, ...props }: AddCopiesDialogProps) {
  // Whether anything is ticked, told up by the form: a batch is work, and a
  // click that strays past the dialog's edge must not throw it away. Escape
  // and Cancel still close it — those are asked for.
  const [picking, setPicking] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setPicking(false)
        onOpenChange(next)
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        onInteractOutside={(event) => {
          if (picking) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>{copy.lakes.addCopies}</DialogTitle>
          <DialogDescription>{copy.lakes.addCopiesDescription}</DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog, so every opening starts with nothing
            ticked rather than from an abandoned batch. */}
        {open ? (
          <AddCopiesForm
            {...props}
            onPicking={setPicking}
            onDone={() => {
              setPicking(false)
              onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function AddCopiesForm({
  slug,
  env,
  defaultLocale,
  fields,
  onAdd,
  onPicking,
  onDone,
}: Omit<AddCopiesDialogProps, 'open' | 'onOpenChange'> & {
  onPicking: (picking: boolean) => void
  onDone: () => void
}) {
  const copies = useCopyCandidates(slug, env, defaultLocale)
  const baseId = useId()
  const [typed, setTyped] = useState('')
  /**
   * The batch, in the order it was ticked. A name is fixed when its copy is
   * ticked and changes only when the person edits it: unticking an earlier
   * pick never renames a later one (Review Focus 2).
   */
  const [picks, setPicks] = useState<LakeEntry[]>([])

  const picking = picks.length > 0
  useEffect(() => onPicking(picking), [picking, onPicking])

  /**
   * Where focus goes once a pick is removed by its button, which goes with
   * it: the next pick's button, the previous one's, or the search box when no
   * pick is left — never `<body>` inside a dialog. A pick's key in a box of
   * its own, because a copy may be called `search` too.
   */
  const focusAfterRemove = useRef<{ key: string } | 'search' | null>(null)

  const draftNames = useMemo(() => new Set(fields.map((field) => field.name)), [fields])

  /** Which field names each copy already sits under in this lake. */
  const inLake = useMemo(() => {
    const byKey = new Map<string, string[]>()
    for (const { key, name } of fields) byKey.set(key, [...(byKey.get(key) ?? []), name])
    return byKey
  }, [fields])

  const matches = useMemo(() => matching(copies.candidates, typed), [copies.candidates, typed])
  const shown = matches.slice(0, SHOWN)

  // Against the lake's names and every other pick's — by count rather than by
  // a list of the others per pick, which at a thousand fields would be a
  // million comparisons a keystroke.
  const problems = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { name } of picks) counts.set(name, (counts.get(name) ?? 0) + 1)
    const found = new Map<string, string>()
    for (const { key, name } of picks) {
      const taken = draftNames.has(name) || (counts.get(name) ?? 0) > 1
      const problem = fieldNameProblem(name, taken ? [name] : [])
      if (problem !== null) found.set(key, problem)
    }
    return found
  }, [picks, draftNames])

  const room = Math.max(0, MAX_LAKE_FIELDS - fields.length)
  const full = picks.length >= room
  const ticked = new Set(picks.map((pick) => pick.key))
  // Said only once the cap is what decides: while every copy could still be
  // ticked, a sentence about a thousand fields is noise.
  const capped = room < copies.candidates.length

  function toggle(key: string, checked: boolean) {
    setPicks((current) => {
      if (!checked) return current.filter((pick) => pick.key !== key)
      if (current.some((pick) => pick.key === key) || current.length >= room) return current
      const taken = new Set([...draftNames, ...current.map((pick) => pick.name)])
      return [...current, { key, name: suggestFieldName(key, taken) }]
    })
  }

  function removePick(key: string) {
    const at = picks.findIndex((pick) => pick.key === key)
    const next = picks[at + 1] ?? picks[at - 1]
    focusAfterRemove.current = next === undefined ? 'search' : { key: next.key }
    toggle(key, false)
  }

  function rename(key: string, name: string) {
    setPicks((current) => current.map((pick) => (pick.key === key ? { ...pick, name } : pick)))
  }

  const optionId = (index: number) => `${baseId}-option-${index}`
  const problemId = (index: number) => `${baseId}-problem-${index}`
  const removeId = (key: string) => `${baseId}-remove-${key}`
  const searchId = `${baseId}-search`
  useEffect(() => {
    const target = focusAfterRemove.current
    if (target === null) return
    focusAfterRemove.current = null
    document.getElementById(target === 'search' ? searchId : removeId(target.key))?.focus()
  })

  let list: ReactNode
  if (copies.isError) {
    list = <ErrorState error={copies.error} onRetry={copies.refetch} className="py-6" />
  } else if (copies.isPending) {
    list = <LoadingState label={copy.lakes.loadingCopies} />
  } else if (copies.candidates.length === 0) {
    list = <p className="py-4 text-muted-foreground">{copy.lakes.noCopies}</p>
  } else if (matches.length === 0) {
    list = <p className="py-4 text-muted-foreground">{copy.lakes.noCopyMatches}</p>
  } else {
    list = (
      <>
        <div
          role="group"
          aria-label={copy.lakes.copiesList}
          className="flex max-h-64 flex-col overflow-y-auto rounded-md border"
        >
          {shown.map((candidate, index) => {
            const checked = ticked.has(candidate.key)
            const names = inLake.get(candidate.key)
            const noteId = `${optionId(index)}-note`
            return (
              <div
                key={candidate.key}
                className="flex items-start gap-3 border-b px-3 py-2 last:border-b-0 has-disabled:opacity-60"
              >
                <Checkbox
                  id={optionId(index)}
                  className="mt-0.5"
                  checked={checked}
                  disabled={!checked && full}
                  aria-describedby={names === undefined ? undefined : noteId}
                  onCheckedChange={(value) => toggle(candidate.key, value === true)}
                />
                <div className="flex min-w-0 flex-col">
                  {/* The title and the key name the box; the note about the
                      lake describes it, so a screen reader hears the copy
                      first and that it is already here second. */}
                  <label
                    htmlFor={optionId(index)}
                    className="flex min-w-0 cursor-pointer flex-col peer-disabled:cursor-not-allowed"
                  >
                    {candidate.title === '' ? null : (
                      <span className="truncate font-medium">{nameOf(candidate)}</span>
                    )}
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {candidate.key}
                    </span>
                  </label>
                  {names === undefined ? null : (
                    <span id={noteId} className="text-xs text-muted-foreground">
                      {copy.lakes.alreadyIn(names)}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        {matches.length > SHOWN ? (
          <p className="text-xs text-muted-foreground">
            {copy.lakes.showingFirst(SHOWN, matches.length)}
          </p>
        ) : null}
      </>
    )
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (picks.length === 0 || problems.size > 0) return
        onAdd(picks)
        onDone()
      }}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor={searchId} className="font-medium">
          {copy.lakes.searchCopies}
        </label>
        <Input
          id={searchId}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>

      {list}

      {capped ? (
        <p className="text-xs text-muted-foreground">
          {copy.lakes.roomFor(room - picks.length, MAX_LAKE_FIELDS)}
        </p>
      ) : null}

      {picks.length === 0 ? null : (
        <section className="flex flex-col gap-2" aria-labelledby={`${baseId}-names`}>
          <h3 id={`${baseId}-names`} className="font-medium">
            {copy.lakes.fieldNames}
          </h3>
          {picks.map((pick, index) => {
            const problem = problems.get(pick.key) ?? null
            return (
              <div key={pick.key} className="flex flex-col gap-1">
                <span className="truncate font-mono text-xs text-muted-foreground">{pick.key}</span>
                <div className="flex items-center gap-1">
                  <Input
                    value={pick.name}
                    onChange={(event) => rename(pick.key, event.target.value)}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={copy.lakes.fieldInput(pick.key)}
                    aria-invalid={problem !== null || undefined}
                    aria-describedby={problem === null ? undefined : problemId(index)}
                    className="font-mono"
                  />
                  {/* Here as well as on the list's box: a search that no
                      longer matches a pick hides its box, and the pick would
                      otherwise be one nobody could take back. */}
                  <Button
                    id={removeId(pick.key)}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={copy.lakes.removePick(pick.key)}
                    onClick={() => removePick(pick.key)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                {problem === null ? null : (
                  <p id={problemId(index)} className="text-xs text-destructive">
                    {problem}
                  </p>
                )}
              </div>
            )
          })}
        </section>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={picks.length === 0 || problems.size > 0}>
          {copy.lakes.addN(picks.length)}
        </Button>
      </DialogFooter>
    </form>
  )
}
