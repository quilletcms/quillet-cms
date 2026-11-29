import { useId, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { bodyErrorMessage, isApiError } from '@/api/errors'
import { readDocument, useDocument, usePutDocument } from '@/api/hooks/documents'
import { useLakes } from '@/api/hooks/lakes'
import { Banner } from '@/components/states/banner'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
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
import { lakeKeyOf } from '@/lib/key'
import {
  lakePath,
  MAX_LAKE_FIELDS,
  pathProblems,
  readLakeBody,
  suggestFieldPath,
  writeLakeBody,
} from '@/lib/lakes'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The code a conditional save is refused with when the head moved (§4). */
const CONFLICT_CODE = 'conflict'

interface AddToLakeDialogProps {
  project: ProjectView
  /** The environment the copy is open in, and the lake is saved in. */
  env: string
  /** The `?env=` the URL carries, so the links out of here stay put. */
  urlEnv: string | undefined
  copyKey: string
  open: boolean
  onOpenChange(open: boolean): void
}

/**
 * Add to data lake (design §8.3): the copy on screen becomes one field of a
 * lake, under a path taken from its key (`errors/retry` → `errors.retry`) and
 * checked against the lake's other paths — taken, inside a copy, or holding
 * copies — before it is saved.
 *
 * Saved straight away, as a new *draft* of that lake — there is no lake page
 * open to hold the edit until a Save — and conditionally, against the version
 * read at the moment of the click, so a field somebody else added in the
 * meantime is never written over. The lake still has to be published, and
 * the dialog says so.
 */
export function AddToLakeDialog({ open, onOpenChange, ...props }: AddToLakeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.lakes.addToLake}</DialogTitle>
          <DialogDescription>{copy.lakes.addToLakeDescription(props.copyKey)}</DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog, so every opening starts from the first
            lake and a fresh path rather than from an abandoned one. */}
        {open ? <AddToLakeForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function AddToLakeForm({
  project,
  env,
  urlEnv,
  copyKey,
}: Omit<AddToLakeDialogProps, 'open' | 'onOpenChange'>) {
  const lakes = useLakes(project.slug, env)
  const selectId = useId()
  const nameId = useId()
  const problemId = useId()
  const [chosen, setChosen] = useState<string | null>(null)
  const lake = chosen ?? lakes.items[0]?.name ?? null

  const lakeDoc = useDocument(project.slug, env, lakeKeyOf(lake ?? ''), project.defaultLocale, {
    enabled: lake !== null,
  })
  // `null` until the chosen lake's own body is here — never the last lake's.
  const entries = useMemo(
    () =>
      lake !== null && lakeDoc.data?.key === lakeKeyOf(lake)
        ? readLakeBody(lakeDoc.data.content)
        : null,
    [lake, lakeDoc.data],
  )
  const paths = useMemo(() => (entries ? entries.map((entry) => entry.name) : []), [entries])
  const already = entries
    ? entries.filter((entry) => entry.key === copyKey).map((entry) => entry.name)
    : []

  const [name, setName] = useState('')
  // Reseeded whenever the lake changes — once its body has arrived, since the
  // suggestion has to step past the paths that body already holds. Set while
  // rendering rather than in an effect, so the input never shows the last
  // lake's suggestion for a frame.
  const [seededFor, setSeededFor] = useState<string | null>(null)
  if (lake !== null && entries !== null && seededFor !== lake) {
    setSeededFor(lake)
    setName(suggestFieldPath(copyKey, new Set(paths)))
  }

  const put = usePutDocument(project.slug, env)
  const [failure, setFailure] = useState<string | null>(null)
  const [added, setAdded] = useState<{ lake: string; field: string } | null>(null)
  // The fresh read and the save together: a second click while the read is in
  // flight would append the field twice.
  const [saving, setSaving] = useState(false)

  const full = entries !== null && entries.length >= MAX_LAKE_FIELDS
  const problem = entries === null ? null : (pathProblems([...paths, name]).at(-1) ?? null)
  const ready = lake !== null && entries !== null && seededFor === lake
  const canAdd = ready && !full && problem === null && !saving

  async function add() {
    if (lake === null || !canAdd) return
    setFailure(null)
    setSaving(true)
    try {
      // Read again, here: the body on screen is the one the dialog opened
      // with, and the save must append to the one the lake holds now.
      const fresh = await readDocument(project.slug, env, lakeKeyOf(lake), project.defaultLocale)
      const current = readLakeBody(fresh.content)
      if (current.length >= MAX_LAKE_FIELDS) {
        setFailure(copy.lakes.tooManyFields(MAX_LAKE_FIELDS))
        return
      }
      const clash = pathProblems([...current.map((entry) => entry.name), name]).at(-1) ?? null
      if (clash !== null) {
        setFailure(clash)
        return
      }
      await put.mutateAsync({
        key: fresh.key,
        locale: fresh.locale,
        ifMatch: fresh.contentHash,
        body: {
          type: 'json',
          content: writeLakeBody([...current, { name, key: copyKey }]),
          title: fresh.title,
          order: fresh.order,
          tags: fresh.tags,
          // No note: leaving it out is how the editor says "none" too.
        },
      })
      setAdded({ lake, field: name })
    } catch (error) {
      setFailure(
        isApiError(error) && error.code === CONFLICT_CODE
          ? copy.lakes.lakeMovedOn
          : bodyErrorMessage(error),
      )
    } finally {
      setSaving(false)
    }
  }

  if (added !== null) {
    return (
      <>
        <Banner tone="success">
          <span className="flex flex-col gap-1">
            <span>{copy.lakes.addedToLake(added.lake, added.field)}</span>
            <Link
              to={lakePath(project.slug, added.lake)}
              search={{ env: urlEnv }}
              className="w-fit underline underline-offset-4"
            >
              {copy.lakes.openLake(added.lake)}
            </Link>
          </span>
        </Banner>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button">Close</Button>
          </DialogClose>
        </DialogFooter>
      </>
    )
  }

  if (lakes.isError) {
    return <ErrorState error={lakes.error} onRetry={lakes.refetch} className="py-6" />
  }
  if (lakes.isPending) return <LoadingState label={copy.lakes.loadingList} rows={2} />
  if (lakes.items.length === 0) {
    return (
      <>
        <p className="text-muted-foreground">
          {copy.lakes.noLakesYet}{' '}
          <Link
            to="/p/$project/lakes"
            params={{ project: project.slug }}
            search={{ env: urlEnv }}
            className="text-foreground underline underline-offset-4"
          >
            {copy.lakes.newLake}
          </Link>
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </>
    )
  }

  // What is said under the path: the lake's cap first, since no path fixes
  // that; then what is wrong with the path.
  const said = full ? copy.lakes.tooManyFields(MAX_LAKE_FIELDS) : problem

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
      {failure === null ? null : <Banner tone="error">{failure}</Banner>}

      <div className="flex flex-col gap-2">
        <label htmlFor={selectId} className="font-medium">
          {copy.lakes.lakeSelect}
        </label>
        <NativeSelect
          id={selectId}
          value={lake ?? ''}
          onChange={(event) => {
            setChosen(event.target.value)
            setFailure(null)
          }}
          className="min-w-48"
        >
          {lakes.items.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </NativeSelect>
      </div>

      {lakeDoc.isError ? (
        <ErrorState error={lakeDoc.error} onRetry={() => void lakeDoc.refetch()} className="py-6" />
      ) : !ready ? (
        <LoadingState label={copy.lakes.loadingLake} rows={1} />
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor={nameId} className="font-medium">
            Path
          </label>
          <Input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={said !== null || undefined}
            aria-describedby={said === null ? undefined : problemId}
            className="font-mono"
          />
          {said === null ? null : (
            <p id={problemId} className="text-xs text-destructive">
              {said}
            </p>
          )}
          {already.length === 0 ? null : (
            <p className="text-xs text-muted-foreground">{copy.lakes.alreadyInLake(already)}</p>
          )}
        </div>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={!canAdd}>
          Add
        </Button>
      </DialogFooter>
    </form>
  )
}
