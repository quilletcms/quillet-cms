import { useDeferredValue, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { Upload } from 'lucide-react'
import { useAssets, type AssetView } from '@/api/hooks/assets'
import { useFolders } from '@/api/hooks/folders'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import {
  describeAccept,
  TYPE_FILTERS,
  WIDGET_FAMILY,
  WIDGET_NOUN,
  type FileWidget,
  type TypeFilter,
} from '@/lib/mime'
import { AssetGridSkeleton, LoadMore, TILE_COLUMNS } from './asset-grid'
import { assetMeta, fieldLimitDescription, isPrivate, noMatchDescription } from './asset-meta'
import { AssetThumb, PrivateBadge, TILE_FRAME, TILE_THUMB } from './asset-tile'
import { FolderBreadcrumb } from './folder-breadcrumb'
import { FolderTile } from './folder-tile'
import { UploadDialog, type UploadDialogProps } from './upload-dialog'
import { UploadPanel } from './upload-panel'
import { useUploadQueue } from './use-upload-queue'

/** The API caps `q` at 100 characters; sending more is a 422 about nothing. */
const MAX_QUERY = 100

/** As many tiles as the dialog shows without becoming a page of its own. */
const SKELETON_TILES = 8

export interface AssetPickerProps {
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
  widget: FileWidget
  /** The field's `accept` (§8.2), sent as the listing's repeated `mime`. */
  accept?: string[]
  /** The field's `maxBytes` (§8.2), applied to each page as it arrives. */
  maxBytes?: number
  onChoose: (asset: AssetView) => void
  /**
   * Why this caller will not take a given file, or `null` — a file that is
   * *listed* and not choosable.
   *
   * The opposite of `accept`, deliberately. `accept` narrows the listing at the
   * API, which is right when a file of the wrong type is simply not what the
   * field is for; this is for a file that is the right kind and still cannot be
   * used, where a shorter list would read as a missing file. A Markdown image
   * is the case it exists for: a private file's URL is signed and expires, so
   * it cannot go in a body — and somebody who uploaded it five minutes ago has
   * to be told that rather than left looking for it (§3.2).
   */
  refusal?: (asset: AssetView) => string | null
  /**
   * What the Upload tab inside this dialog has already been decided about.
   *
   * Threaded rather than re-derived, because the dialog it reaches is the
   * project's own upload dialog and every other rule it enforces — the cap,
   * the `accept`, the per-file alt, the refusals — has to stay exactly as it
   * is. Today it carries one answer: a Markdown image may only be public, so
   * the picker that pins `image/*` also pins the privacy of anything uploaded
   * through it (§3.2).
   */
  uploadDefaults?: Pick<UploadDialogProps, 'lockVisibility'>
  /**
   * A caller for whom an upload is itself the answer.
   *
   * Every file that lands is handed over as it lands, and the dialog then
   * closes itself once every row it is holding has landed — so a batch is not
   * cut short by the first file home, and a row that failed or is waiting for
   * a decision keeps the dialog open over the sentence that explains it.
   *
   * Without it the dialog does what it has always done: the file that landed
   * becomes the highlight, and Choose is what takes it.
   */
  onUploaded?: (asset: AssetView) => void
  /**
   * Focus, once the dialog has closed, for a caller with somewhere better to
   * put it than the control that opened the dialog.
   *
   * Answer `true` to say focus has been dealt with; anything else leaves it to
   * the opener, which is what a form field wants. The JSON view is the caller
   * that wants the other thing: it writes at the cursor, so the person belongs
   * back in the text rather than on the toolbar button they passed through.
   *
   * Called after the dialog is gone rather than when the file is chosen,
   * because until then the focus scope is still holding focus and about to
   * hand it somewhere itself.
   */
  returnFocus?: () => boolean
}

/**
 * One dialog for both callers (spec §9.4): the form field and the JSON view.
 *
 * Everything the dialog is made of lives in `PickerBody`, which Radix mounts
 * when the dialog opens and unmounts when it closes. That is not a detail: a
 * form may hold a dozen of these, and a picker that listed the project's files
 * from its own render would cost a round trip per field on every screen that
 * has one — the rule the tree's references query already lives by (dashboard
 * rulings R18). It is also what makes a reopened dialog a fresh one, rather
 * than the last search and the last highlight left where somebody abandoned
 * them.
 */
export function AssetPicker({ open, onOpenChange, returnFocus, ...rest }: AssetPickerProps) {
  /**
   * Whatever had focus when the dialog opened, so it can have it back.
   *
   * Radix hands a closing dialog's focus to its `DialogTrigger`, and this
   * dialog has none: it is opened by a button in a form field or by one in the
   * editor's toolbar, neither of which is the trigger primitive. Left alone,
   * that path prevents the focus scope's own restore and then focuses
   * `null` — so Escape drops somebody out of the form and onto `<body>`, which
   * is a lost place in a page they were half-way through editing.
   *
   * Read in `onOpenAutoFocus`, which the focus scope dispatches *before* it
   * moves focus into the dialog, so what it reads is still the opener.
   */
  const opener = useRef<HTMLElement | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The frame already caps its own height and sticks its header and
          footer to the body's edges; here the body itself must not scroll,
          because the search box and the Upload button have to stay in reach
          while somebody scrolls a hundred files. So the list is the one thing
          that scrolls. */}
      <DialogContent
        className="sm:max-w-3xl"
        bodyClassName="flex flex-col overflow-hidden"
        onOpenAutoFocus={() => {
          const focused = document.activeElement
          opener.current = focused instanceof HTMLElement ? focused : null
        }}
        onCloseAutoFocus={(event) => {
          // Ours rather than Radix's: the handler after this one focuses a
          // trigger that does not exist. Skipped for an opener that has since
          // left the page, where the browser's own answer is the better one.
          //
          // The caller goes first, because the only caller that answers here
          // has a cursor to put somebody back at.
          if (returnFocus?.()) {
            event.preventDefault()
            return
          }
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }}
      >
        <PickerBody onOpenChange={onOpenChange} {...rest} />
      </DialogContent>
    </Dialog>
  )
}

/**
 * The files, as a listbox of tiles.
 *
 * A `listbox` rather than a grid of buttons, because a choice among many is
 * what a listbox is for: one tab stop, arrows to move, Enter to take, and a
 * "Choose" for the pointer that highlighted an option by clicking it. The list
 * itself holds focus and names the active option through
 * `aria-activedescendant`, so the highlight and the announcement are one thing
 * — the same pattern the reference picker's combobox uses, for the same
 * reason.
 *
 * Nothing is highlighted until somebody moves to it. An opened dialog whose
 * first file is already armed is one Enter away from choosing a file nobody
 * looked at, which is the mistake the reference picker's manual selection
 * avoids too.
 *
 * `accept` goes to the API as the listing's `mime` filter, so tiles of the
 * wrong type are never fetched; `maxBytes` is a client-side filter on each
 * page, which is why a page can come back short and "Load more" is offered
 * whenever the API says there is another one.
 */
function PickerBody({
  slug,
  onOpenChange,
  widget,
  accept,
  maxBytes,
  onChoose,
  refusal,
  uploadDefaults,
  onUploaded,
}: Omit<AssetPickerProps, 'open'>) {
  const baseId = useId()
  const listId = `${baseId}-files`
  const [q, setQ] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  // Deferred rather than debounced, as the Media page's box is: the box stays
  // responsive and the listing follows a beat behind.
  const deferredQ = useDeferredValue(q.trim().slice(0, MAX_QUERY))
  // The schema's list wins over the Type select, which is why the select is
  // not drawn at all when there is one: two filters for one thing, with the
  // person's the one that cannot widen the schema's.
  const pinned = accept !== undefined && accept.length > 0
  const chosenFamily = TYPE_FILTERS.find((filter) => filter.value === type)?.mime
  // The widget's own family where it has one — `image/*`, `video/*` — so a
  // dialog opened for a clip never fetches a tile it would refuse (§9.4).
  const family = WIDGET_FAMILY[widget]
  const mime = pinned
    ? accept
    : family !== undefined
      ? [`${family}*`]
      : chosenFamily
        ? [chosenFamily]
        : undefined
  // The folder being browsed, or `null` for "All files" — the same notion the
  // Media page keeps, and for the same reason `null` is never sent as the
  // listing's literal `root`: this dialog's own "All files" promises every
  // file of the project, foldered or not, not only the ones sitting loose at
  // the top.
  const [folderId, setFolderId] = useState<string | null>(null)
  const folders = useFolders(slug)
  const allFolders = folders.data?.items ?? []
  const childFolders = allFolders.filter((folder) => folder.parentId === folderId)
  const assets = useAssets(slug, {
    ...(deferredQ ? { q: deferredQ } : {}),
    ...(mime ? { mime } : {}),
    ...(folderId ? { folder: folderId } : {}),
  })
  const items =
    maxBytes === undefined ? assets.items : assets.items.filter((asset) => asset.size <= maxBytes)

  /**
   * Which file the keyboard is on, by its id rather than its place.
   *
   * The listing keeps the previous page while a narrower one is in flight and
   * `maxBytes` takes files out of each page as it lands, so the option at a
   * given index is not the option that was there a keystroke ago. An index
   * would move the highlight to a neighbour without anybody touching it, and
   * "Choose" would then write a file nobody picked. A highlight whose file has
   * gone simply goes with it.
   */
  const [active, setActive] = useState<string | null>(null)
  /** Why this file cannot be taken, for a caller that refuses some of them. */
  const refusedBy = (asset: AssetView) => refusal?.(asset) ?? null
  const uploadButton = useRef<HTMLButtonElement>(null)
  // The folder a pending upload would land in, or `undefined` for no dialog.
  // Only a destination: the dialog opens empty and files are chosen inside it,
  // the same way the Media page does it.
  const [uploadInto, setUploadInto] = useState<string | null | undefined>(undefined)
  // No `onUploaded` here would leave a freshly uploaded file unselected: the
  // Media page skips it because its own listing refresh is enough, but this
  // dialog's whole point is picking one file, so the one that just landed
  // becomes the highlight (spec §9.4).
  const queue = useUploadQueue({
    slug,
    onUploaded: (asset) => {
      setActive(asset.id)
      // The one file that can arrive here and still be refused: an upload the
      // project already held, handed back as the file it already is. The
      // highlight is harmless — `Choose` refuses it like any other tile — but
      // a caller that takes an upload as its answer would be given a file its
      // own rule says it cannot have, so it is not told about this one.
      if (refusedBy(asset) === null) onUploaded?.(asset)
    },
    // What the Upload tab pinned, told to the queue as well: the dialog's
    // toggle is only half the answer, because the mismatch that comes back
    // from the API offers the file with the *other* visibility.
    lockVisibility: uploadDefaults?.lockVisibility,
  })
  // Whether the dialog has nothing left to report: every row home, none
  // failed and none waiting for a decision. Only then is a caller that takes
  // an upload as its answer finished with this dialog — a refusal or a
  // mismatch is a sentence somebody has to read, and closing over it would be
  // the dialog hiding the one thing it had to say.
  const allLanded =
    queue.rows.length > 0 &&
    queue.rows.every((row) => row.status === 'done' || row.status === 'duplicate')
  useEffect(() => {
    if (onUploaded !== undefined && allLanded) onOpenChange(false)
  }, [allLanded, onUploaded, onOpenChange])

  const empty = assets.isSuccess && items.length === 0
  /** What the person set, and can therefore clear: the box and the select. */
  const searched = deferredQ !== '' || type !== 'all'
  /**
   * What the *schema* set, which nobody in this dialog set or can clear
   * (§8.2): `accept` — or the family an `image` or `video` widget pins without
   * one — and `maxBytes`, which is applied to each page as it lands.
   *
   * It counts as a filter for exactly the reason the search box does: a
   * listing it emptied is not an empty project, and a dialog that says it is
   * has told somebody to go and upload a file that is already there.
   */
  const constrained = pinned || widget !== 'file' || maxBytes !== undefined
  /**
   * Whether the project holds no file at all, which is a different fact from
   * this listing being empty.
   *
   * `usage.bytes` is the project's own total and rides on every page of every
   * listing, whatever filter asked for it — so telling an empty project apart
   * from a listing a filter emptied costs nothing, and the dialog can say the
   * true one of the two rather than guessing. Without it, a field that pins
   * `image/*` could never reach "No files in this project yet" at all.
   */
  const projectEmpty = (assets.usage?.bytes ?? 0) === 0
  // A folder is open — the listing is narrowed the way the search box narrows
  // one, but by a position rather than by a query, which is why it plays the
  // same part `inFolder` plays on the Media page: it keeps `bare` from firing
  // over a folder that merely has nothing in it while the project holds files
  // elsewhere, and it is the condition an empty folder's own sentence below
  // needs to tell that apart from "nothing matches".
  const inFolder = folderId !== null
  /** The project holds nothing at all — not "nothing matches" and not "this folder is empty". */
  const bare = empty && !searched && !inFolder && (!constrained || projectEmpty)
  // The one state whose action is the whole point: an empty project needs an
  // upload, so that button takes focus rather than a search box with nothing
  // to search.
  useEffect(() => {
    if (bare) uploadButton.current?.focus()
  }, [bare])

  const at = active === null ? -1 : items.findIndex((asset) => asset.id === active)
  const optionId = (index: number) => `${listId}-${index}`

  function choose(index: number) {
    const asset = items[index]
    if (asset === undefined) return
    // A file the caller will not take is reachable, highlightable and
    // announced, and this is the one thing it is not. Both ways in are
    // stopped here rather than at the two controls, so a keyboard and a
    // pointer cannot come to disagree about it.
    if (refusedBy(asset) !== null) return
    onChoose(asset)
    // The dialog closes itself, so neither caller has to remember to: a picker
    // left open over the field it just wrote is a second choice waiting to be
    // made by accident.
    onOpenChange(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (items.length === 0) return
    const last = items.length - 1
    const moves: Record<string, number> = {
      ArrowRight: at < 0 ? 0 : Math.min(last, at + 1),
      ArrowDown: at < 0 ? 0 : Math.min(last, at + 1),
      ArrowLeft: at < 0 ? last : Math.max(0, at - 1),
      ArrowUp: at < 0 ? last : Math.max(0, at - 1),
      Home: 0,
      End: last,
    }
    if (event.key in moves) {
      event.preventDefault()
      setActive(items[moves[event.key]].id)
      return
    }
    if (event.key === 'Enter' && at >= 0) {
      event.preventDefault()
      choose(at)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{`Choose ${WIDGET_NOUN[widget]}`}</DialogTitle>
        <DialogDescription>{describeAccept(widget, accept, maxBytes)}</DialogDescription>
      </DialogHeader>

      {/* Only once the project has a folder, the same condition the Media
          page keeps: a project with no folders gets the dialog it had before
          folders existed. */}
      {allFolders.length > 0 ? (
        <FolderBreadcrumb folders={allFolders} at={folderId} onNavigate={setFolderId} />
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        {/* A search box and a type over nothing at all are two controls that
            cannot change what is on screen — the same rule the Media page
            keeps. They come back with the first file, and stay while a filter
            is what emptied the dialog, because that is the state they are the
            way out of. */}
        {bare ? null : (
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label
              htmlFor={`${baseId}-search`}
              className="text-xs font-medium text-muted-foreground"
            >
              Search by name
            </label>
            <Input
              id={`${baseId}-search`}
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              maxLength={MAX_QUERY}
            />
          </div>
        )}
        {bare || pinned || family !== undefined ? null : (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${baseId}-type`} className="text-xs font-medium text-muted-foreground">
              Type
            </label>
            <NativeSelect
              id={`${baseId}-type`}
              value={type}
              onChange={(event) => setType(event.target.value as TypeFilter)}
            >
              {TYPE_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        {/* The only offer a project with no files in it has, so it is the
            whole row rather than the end of one. */}
        <div className={cn('flex items-end gap-3', bare && 'ml-auto')}>
          <Button ref={uploadButton} variant="outline" onClick={() => setUploadInto(folderId)}>
            <Upload aria-hidden="true" />
            Upload
          </Button>
        </div>
      </div>

      <UploadPanel
        rows={queue.rows}
        summary={queue.summary}
        onDismiss={queue.dismiss}
        onRetry={queue.retry}
        onUseExisting={queue.useExisting}
        // A link to Media rather than a handler: this is a dialog inside an
        // editor, and a sheet opened over it would stack two dialogs and lose
        // the draft underneath. A new tab for the same reason — the choice
        // being made here is still waiting.
        reviewHref={(asset) => `/p/${slug}/media?asset=${encodeURIComponent(asset.id)}`}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        {/* The folders directly inside the one being browsed, before the
            files — the same order and the same shared `FolderTile` the Media
            page draws them with, so choosing an image from the editor can
            browse rather than scroll. Absent when there are none, rather than
            an empty `<ul>` a screen reader would announce as "list, 0 items"
            for no reason.

            `manageable={false}`: this dialog's whole contract is "choose a
            file", and an irreversible verb for a sibling object nobody opened
            it to manage does not belong in it — nor does an internal move,
            which this picker offers nowhere at all. The Media page is where a
            folder is managed and keeps both affordances. */}
        {childFolders.length > 0 ? (
          <ul aria-label="Folders" className={TILE_COLUMNS}>
            {childFolders.map((folder) => (
              <li key={folder.id}>
                <FolderTile folder={folder} onOpen={(next) => setFolderId(next.id)} />
              </li>
            ))}
          </ul>
        ) : null}

        {assets.isPending ? (
          <AssetGridSkeleton label="Loading files" count={SKELETON_TILES} />
        ) : assets.isError ? (
          <ErrorState error={assets.error} onRetry={assets.refetch} />
        ) : empty && inFolder && !searched && !constrained ? (
          // A sentence about this folder rather than about the project, which
          // may hold files filed elsewhere — the same distinction the Media
          // page's "Nothing in this folder" draws, so a folder with nothing in
          // it does not read as "No files match" over a search nobody ran.
          <EmptyState
            title="Nothing in this folder"
            description="Upload a file while this folder is open and it lands in it, or choose a different one above."
          />
        ) : empty ? (
          <EmptyState
            title={bare ? 'No files in this project yet — upload one.' : 'No files match'}
            description={
              bare
                ? 'Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires.'
                : [
                    searched
                      ? noMatchDescription(deferredQ, pinned || widget !== 'file' ? 'all' : type)
                      : null,
                    constrained ? fieldLimitDescription(widget, accept, maxBytes) : null,
                  ]
                    .filter(Boolean)
                    .join(' ')
            }
            // The page behind an emptied one is still there: `maxBytes` takes
            // files out of a page that had a `nextCursor`, so "nothing here"
            // can have another page behind it. The offer belongs *in* the
            // state rather than under it — a Load more drawn beside a panel
            // saying there is nothing is the pair of them disagreeing.
            action={
              <LoadMore
                hasNextPage={assets.hasNextPage}
                isFetchingNextPage={assets.isFetchingNextPage}
                onLoadMore={assets.fetchNextPage}
              />
            }
          />
        ) : (
          <>
            <ul
              id={listId}
              role="listbox"
              aria-label="Files"
              tabIndex={0}
              // The files are the last filter's while the next one is in flight,
              // faded and busy rather than thrown away for a skeleton — the same
              // trade the grid makes, and the reason the highlight is held by id.
              aria-busy={assets.isNarrowing || undefined}
              aria-activedescendant={at >= 0 ? optionId(at) : undefined}
              onKeyDown={onKeyDown}
              className={cn(
                TILE_COLUMNS,
                'rounded-lg p-1 transition-opacity outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                assets.isNarrowing && 'opacity-60',
              )}
            >
              {items.map((asset, index) => {
                const refused = refusedBy(asset)
                return (
                  <li
                    key={asset.id}
                    id={optionId(index)}
                    role="option"
                    // Named by the file and nothing else: the name and the meta
                    // below are the same words drawn, so a screen reader hears the
                    // file once rather than twice — except Private, which the meta
                    // line carries and the name does not, so a private file's
                    // label grows the one word the badge draws for sighted eyes.
                    aria-label={isPrivate(asset) ? `${asset.name}, Private` : asset.name}
                    aria-selected={index === at}
                    // `aria-disabled` rather than taking the tile out of the
                    // list: the arrow keys still reach it, which is the whole
                    // point — an option a screen reader cannot land on is an
                    // option that never gets to explain itself.
                    aria-disabled={refused === null ? undefined : true}
                    aria-describedby={refused === null ? undefined : `${optionId(index)}-refusal`}
                    onClick={() => setActive(asset.id)}
                    onDoubleClick={() => choose(index)}
                    className={cn(
                      TILE_FRAME,
                      'cursor-default',
                      // `primary` rather than `ring`: the highlight is the only
                      // thing saying which file Choose will take, and `ring` on a
                      // card measures 2.59:1 — under the 3:1 a state indicator
                      // owes anybody, and not a rule axe has. The checkbox marks
                      // itself checked with the same colour.
                      index === at
                        ? 'border-primary ring-2 ring-primary'
                        : // No hover lift on a tile a click will not take: the
                          // affordance would be promising something it cannot do.
                          refused === null && 'hover:border-ring/40',
                    )}
                  >
                    <div className={cn('relative', TILE_THUMB)}>
                      <AssetThumb asset={asset} />
                      <PrivateBadge asset={asset} />
                    </div>
                    <span aria-hidden="true" className="truncate text-sm font-medium">
                      {asset.name}
                    </span>
                    <span
                      aria-hidden="true"
                      className="truncate text-xs text-on-muted tabular-nums"
                    >
                      {assetMeta(asset)}
                    </span>
                    {refused === null ? null : (
                      <span id={`${optionId(index)}-refusal`} className="sr-only">
                        {refused}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
            <LoadMore
              hasNextPage={assets.hasNextPage}
              isFetchingNextPage={assets.isFetchingNextPage}
              onLoadMore={assets.fetchNextPage}
            />
          </>
        )}
      </div>

      {/* Rendered here, inside this dialog's own `DialogContent`, rather than
          hoisted out to a sibling: Radix stacks dialogs by mount order, so
          this one takes focus over the picker and Escape closes it back to
          the picker rather than closing both. An `undefined` destination
          unmounts it — the same rule the Media page's version follows, and
          for the same reason: a reopened dialog is a fresh one, and its
          previews are object URLs nothing else here is keeping track of. */}
      {uploadInto === undefined ? null : (
        <UploadDialog
          slug={slug}
          open
          onOpenChange={(next) => {
            if (!next) setUploadInto(undefined)
          }}
          defaultFolderId={uploadInto}
          folders={allFolders}
          accept={accept}
          maxBytes={maxBytes}
          widget={widget}
          lockVisibility={uploadDefaults?.lockVisibility}
          onConfirm={queue.add}
        />
      )}

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button disabled={at < 0 || refusedBy(items[at]) !== null} onClick={() => choose(at)}>
          Choose
        </Button>
      </DialogFooter>
    </>
  )
}
