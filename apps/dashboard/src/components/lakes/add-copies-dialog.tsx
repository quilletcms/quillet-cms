import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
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
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import { MAX_LAKE_FIELDS, pathProblems, suggestFieldPath, type LakeEntry } from '@/lib/lakes'
import { foldersOf, underFolder, useCopyCandidates } from './copy-candidates'
import type { DraftField } from './use-lake-draft'
import { useStableKeys, useWindowedRows } from './use-windowed-rows'

/**
 * How many options the list draws. An environment can hold thousands of
 * copies, and a list of checkboxes that long is one nobody scrolls; typing
 * narrows it, and the list says when it is holding some back.
 */
const SHOWN = 100

/** A pick's height before it is measured: its key, its input, and the space under them. */
const PICK_ESTIMATE = 64

interface AddCopiesDialogProps {
  slug: string
  env: string
  /** The project's default locale, which is the one a title is read from. */
  defaultLocale: string
  /** The lake's fields as the draft has them now, saved or not. */
  fields: DraftField[]
  open: boolean
  onOpenChange(open: boolean): void
  /** The picks, in the order they were ticked, each with the path it was given. */
  onAdd(entries: LakeEntry[]): void
}

/**
 * Add copies (design §8.2, amendment §6.2): copies from any folder, ticked
 * into one batch one by one or a whole folder at once, each becoming a field
 * whose path is taken from its key (`errors/card-declined` →
 * `errors.card-declined`) and can be changed before it is added.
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
   * The batch, in the order it was ticked. A path is fixed when its copy is
   * ticked and changes only when the person edits it: unticking an earlier
   * pick never renames a later one (Review Focus 2).
   */
  const [picks, setPicks] = useState<LakeEntry[]>([])

  const picking = picks.length > 0
  useEffect(() => onPicking(picking), [picking, onPicking])

  const pickList = useRef<PickListHandle>(null)
  /** Whether the search box takes focus once the last pick is gone, with its button. */
  const focusSearch = useRef(false)
  /**
   * The pick whose button takes focus once a removal has been drawn. Asked of
   * the list after that render and not before it: the list goes to a pick by
   * its place, and the place a pick has before the removal is the next pick's
   * after it.
   */
  const focusPickNext = useRef<string | null>(null)

  const draftPaths = useMemo(() => fields.map((field) => field.name), [fields])

  /** Which paths each copy already sits under in this lake. */
  const inLake = useMemo(() => {
    const byKey = new Map<string, string[]>()
    for (const { key, name } of fields) byKey.set(key, [...(byKey.get(key) ?? []), name])
    return byKey
  }, [fields])

  const matches = useMemo(() => matching(copies.candidates, typed), [copies.candidates, typed])
  const shown = matches.slice(0, SHOWN)

  // Each pick against the lake's paths and every other pick's, by the rules
  // the field table uses: a path taken, inside a copy or holding copies is a
  // problem to fix here, before it reaches the draft.
  const problems = useMemo(() => {
    const all = pathProblems([...draftPaths, ...picks.map((pick) => pick.name)])
    const found = new Map<string, string>()
    picks.forEach(({ key }, i) => {
      const problem = all[draftPaths.length + i]
      if (problem !== null) found.set(key, problem)
    })
    return found
  }, [picks, draftPaths])

  /** Every folder the listing holds a copy in, from the listing the dialog already has. */
  const folders = useMemo(() => foldersOf(copies.candidates), [copies.candidates])
  const [folder, setFolder] = useState('')
  const [folderStatus, setFolderStatus] = useState('')

  const room = Math.max(0, MAX_LAKE_FIELDS - fields.length)
  const full = picks.length >= room
  const ticked = new Set(picks.map((pick) => pick.key))
  // Said only once the cap is what decides: while every copy could still be
  // ticked, a sentence about the cap is noise.
  const capped = room < copies.candidates.length

  function toggle(key: string, checked: boolean) {
    setPicks((current) => {
      if (!checked) return current.filter((pick) => pick.key !== key)
      if (current.some((pick) => pick.key === key) || current.length >= room) return current
      const taken = new Set([...draftPaths, ...current.map((pick) => pick.name)])
      return [...current, { key, name: suggestFieldPath(key, taken) }]
    })
  }

  /**
   * Every copy under the chosen folder, at any depth, into the batch in key
   * order — once, now: a copy put in the folder later is not added with it.
   * A copy already in the lake is skipped and one already ticked is left as
   * it is; what does not fit under the cap is left out, and the status says
   * how many of each.
   */
  function addFolder() {
    if (folder === '' || full) return
    const fresh = underFolder(copies.candidates, folder).filter((c) => !ticked.has(c.key))
    const wanted = fresh.filter((c) => !inLake.has(c.key))
    const fits = wanted.slice(0, room - picks.length)
    const taken = new Set([...draftPaths, ...picks.map((pick) => pick.name)])
    const added = fits.map(({ key }) => {
      const name = suggestFieldPath(key, taken)
      taken.add(name)
      return { key, name }
    })
    setPicks([...picks, ...added])
    setFolderStatus(
      copy.lakes.folderAdded(
        folder,
        added.length,
        fresh.length - wanted.length,
        wanted.length - fits.length,
        MAX_LAKE_FIELDS,
      ),
    )
    setFolder('')
  }

  /**
   * A pick taken out by its own button, which goes with it: focus goes to the
   * next pick's button, the previous one's, or the search box when no pick is
   * left — never `<body>` inside a dialog. Through the list, which draws that
   * pick first if the window is elsewhere.
   */
  function removePick(key: string) {
    const at = picks.findIndex((pick) => pick.key === key)
    const next = picks[at + 1] ?? picks[at - 1]
    if (next === undefined) focusSearch.current = true
    else focusPickNext.current = next.key
    toggle(key, false)
  }

  function rename(key: string, name: string) {
    setPicks((current) => current.map((pick) => (pick.key === key ? { ...pick, name } : pick)))
  }

  const optionId = (index: number) => `${baseId}-option-${index}`
  const problemId = (index: number) => `${baseId}-problem-${index}`
  const removeId = (key: string) => `${baseId}-remove-${key}`
  const inputId = (key: string) => `${baseId}-path-${key}`
  const searchId = `${baseId}-search`
  const folderId = `${baseId}-folder`
  const fixId = `${baseId}-fix`
  useEffect(() => {
    if (!focusSearch.current) return
    focusSearch.current = false
    document.getElementById(searchId)?.focus()
  })
  useEffect(() => {
    const key = focusPickNext.current
    if (key === null) return
    focusPickNext.current = null
    pickList.current?.focusPick(key, 'remove')
  })
  // The first pick in the list that cannot be added as it is: with a folder
  // of thousands it may be far below what the list shows.
  const firstProblem = problems.size === 0 ? undefined : picks.find((p) => problems.has(p.key))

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

      {folders.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <label htmlFor={folderId} className="font-medium">
            {copy.lakes.addFolder}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              id={folderId}
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
              className="min-w-48"
            >
              <option value="">{copy.lakes.chooseFolder}</option>
              {folders.map(({ prefix, count }) => (
                <option key={prefix} value={prefix}>
                  {copy.lakes.folderOption(prefix, count)}
                </option>
              ))}
            </NativeSelect>
            <Button
              type="button"
              variant="outline"
              disabled={folder === '' || full}
              onClick={addFolder}
            >
              {copy.lakes.addFolderButton}
            </Button>
          </div>
          <p role="status" className="text-xs text-muted-foreground empty:hidden">
            {folderStatus}
          </p>
        </div>
      )}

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
          <PickList
            ref={pickList}
            picks={picks}
            problems={problems}
            onRename={rename}
            onRemove={removePick}
            removeId={removeId}
            inputId={inputId}
            problemId={problemId}
          />
        </section>
      )}

      {firstProblem === undefined ? null : (
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-destructive">
          <span id={fixId}>{copy.lakes.picksToFix(problems.size)}</span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            aria-describedby={fixId}
            onClick={() => pickList.current?.focusPick(firstProblem.key, 'input')}
          >
            {copy.lakes.showFirstPick}
          </Button>
        </p>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={picks.length === 0 || problems.size > 0}
          aria-describedby={firstProblem === undefined ? undefined : fixId}
        >
          {copy.lakes.addN(picks.length)}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** What the form can ask of the pick list. */
interface PickListHandle {
  /**
   * Puts focus in a pick's path input or on its remove button, drawing the
   * pick first and scrolling to it if the window is elsewhere — as the field
   * table's `focusRow` does.
   */
  focusPick(key: string, target: 'input' | 'remove'): void
}

/**
 * The batch's paths, one input each. A folder can put up to 10 000 picks
 * here, so they are drawn a window at a time inside a box of their own
 * (`useWindowedRows`, as the field table is); the pick focus was last in is
 * drawn wherever the window is, so its caret survives a scroll.
 */
function PickList({
  picks,
  problems,
  onRename,
  onRemove,
  removeId,
  inputId,
  problemId,
  ref,
}: {
  picks: LakeEntry[]
  problems: ReadonlyMap<string, string>
  onRename(key: string, name: string): void
  onRemove(key: string): void
  removeId(key: string): string
  inputId(key: string): string
  problemId(index: number): string
  ref?: Ref<PickListHandle>
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const keys = useStableKeys(picks, (pick) => pick.key)
  const [active, setActive] = useState<string | null>(null)
  const keep = useMemo(() => (active === null ? -1 : keys.indexOf(active)), [keys, active])
  const windowed = useWindowedRows({
    scrollRef: scroller,
    keys,
    estimateSize: PICK_ESTIMATE,
    keep,
  })
  const { scrollToIndex } = windowed

  // A pick asked for by `focusPick`, focused once it is drawn.
  const pending = useRef<{ key: string; target: 'input' | 'remove' } | null>(null)
  const focusPending = useCallback(() => {
    const asked = pending.current
    if (asked === null) return
    const element = document.getElementById(
      asked.target === 'remove' ? removeId(asked.key) : inputId(asked.key),
    )
    if (element === null) return
    pending.current = null
    element.focus({ preventScroll: true })
  }, [removeId, inputId])
  useEffect(focusPending)
  useImperativeHandle(
    ref,
    () => ({
      focusPick(key, target) {
        const index = keys.indexOf(key)
        if (index === -1) return
        pending.current = { key, target }
        setActive(key)
        scrollToIndex(index)
        focusPending()
      },
    }),
    [keys, focusPending, scrollToIndex],
  )
  const spacer = (height: number) =>
    height > 0 ? <div aria-hidden="true" style={{ height }} /> : null
  return (
    <div
      ref={scroller}
      className="-mx-1 max-h-72 overflow-y-auto px-1"
      onFocus={(event) => {
        const pick = (event.target as HTMLElement).closest<HTMLElement>('[data-pick]')
        if (pick?.dataset.pick !== undefined) setActive(pick.dataset.pick)
      }}
    >
      {windowed.rows.map(({ item, gapBefore }) => {
        const pick = picks[item.index]
        const index = item.index
        const problem = problems.get(pick.key) ?? null
        return (
          <div key={pick.key}>
            {spacer(gapBefore)}
            <div
              ref={windowed.measure}
              data-index={index}
              data-pick={pick.key}
              className="flex flex-col gap-1 pt-1 pb-2"
            >
              <span className="truncate font-mono text-xs text-muted-foreground">{pick.key}</span>
              <div className="flex items-center gap-1">
                <Input
                  id={inputId(pick.key)}
                  value={pick.name}
                  onChange={(event) => onRename(pick.key, event.target.value)}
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
                  onClick={() => onRemove(pick.key)}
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
          </div>
        )
      })}
      {spacer(windowed.gapAfter)}
    </div>
  )
}
