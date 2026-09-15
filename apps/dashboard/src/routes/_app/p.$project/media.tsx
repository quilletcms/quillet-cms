import { useDeferredValue, useRef, useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { Upload } from 'lucide-react'
import { useAssets, type AssetView } from '@/api/hooks/assets'
import { useFolders } from '@/api/hooks/folders'
import {
  AssetGrid,
  AssetGridSkeleton,
  TILE_COLUMNS,
  type AssetListProps,
} from '@/components/media/asset-grid'
import { noMatchDescription } from '@/components/media/asset-meta'
import { AssetSheet } from '@/components/media/asset-sheet'
import { AssetTable } from '@/components/media/asset-table'
import { DropZone } from '@/components/media/drop-zone'
import { FolderBreadcrumb } from '@/components/media/folder-breadcrumb'
import { FolderTile } from '@/components/media/folder-tile'
import { LayoutToggle } from '@/components/media/layout-toggle'
import { MoveAlert } from '@/components/media/move-alert'
import { NewFolder } from '@/components/media/new-folder'
import { UploadDialog } from '@/components/media/upload-dialog'
import { UploadPanel } from '@/components/media/upload-panel'
import { useLayoutChoice } from '@/components/media/use-layout-choice'
import { useMoveInto } from '@/components/media/use-move-into'
import { useUploadQueue } from '@/components/media/use-upload-queue'
import { type AssetVisibility } from '@/components/media/visibility-toggle'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatBytes } from '@/lib/format-bytes'
import { TYPE_FILTERS, type TypeFilter } from '@/lib/mime'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/media')({
  component: MediaPage,
})

/** The API caps `q` at 100 characters; sending more is a 422 about nothing. */
const MAX_QUERY = 100

/** `1.2 GB of 5 GB used`, or `1.2 GB used` where nothing bounds it (spec §9.1). */
export function usageLine(usage: { bytes: number; quotaBytes: number | null }): string {
  return usage.quotaBytes === null
    ? `${formatBytes(usage.bytes)} used`
    : `${formatBytes(usage.bytes)} of ${formatBytes(usage.quotaBytes)} used`
}

/**
 * The files of one project (spec §9.1) — every environment's, which is why
 * this page ignores the switcher: a logo is the same file on main and on
 * staging, and the section link still carries `?env=` only so a click here
 * never moves somebody between environments.
 */
function MediaPage() {
  const { project, environments } = shell.useLoaderData()
  // The project's default, not the switcher's: this page is project-scoped,
  // and a Used-by link is to the environment the reference is actually in —
  // which is the one environment a link never has to spell out.
  const defaultEnv =
    environments.find((environment) => environment.isDefault)?.key ?? environments[0]?.key ?? ''
  const [layout, setLayout] = useLayoutChoice(project.slug)
  const [q, setQ] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  // A filter over what is already here, unlike the privacy choice made in the
  // upload dialog, which describes files that do not exist yet. Labelled
  // "Show" for that reason: one screen, two different questions about the
  // same word.
  const [shown, setShown] = useState<'all' | AssetVisibility>('all')
  // The folder being viewed, or `null` for "All files" — the top of the
  // breadcrumb and the page's own starting point. `null` here is deliberately
  // *not* sent to the API as the literal `root`: `root` asks for only the
  // unfoldered files, and "All files" is a promise this page already makes in
  // its own copy ("Files shared by every environment of this project") — a
  // file tucked inside a folder has to stay reachable in the plain view a
  // search is run against, and not only after drilling down to find it.
  const [folderId, setFolderId] = useState<string | null>(null)
  const folders = useFolders(project.slug)
  const allFolders = folders.data?.items ?? []
  // Direct children only, the same one level a `folder=<id>` filter reaches:
  // a tile stands for a folder, not its whole subtree, so Logos does not
  // appear a second time once its parent Brand is already showing it.
  const childFolders = allFolders.filter((folder) => folder.parentId === folderId)
  // Deferred rather than debounced: the box stays responsive and the listing
  // follows a beat behind, which is what a search box over a network wants.
  const deferredQ = useDeferredValue(q.trim().slice(0, MAX_QUERY))
  const mime = TYPE_FILTERS.find((filter) => filter.value === type)?.mime
  const assets = useAssets(project.slug, {
    ...(deferredQ ? { q: deferredQ } : {}),
    ...(mime ? { mime: [mime] } : {}),
    ...(shown === 'all' ? {} : { visibility: shown }),
    ...(folderId ? { folder: folderId } : {}),
  })
  // The file whose sheet is open, held as the whole view the tile already has:
  // the sheet draws from it at once and the fetch behind it only matters if
  // somebody else has changed the file since.
  const [open, setOpen] = useState<AssetView | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // What the dialog is about to ask about: the files somebody chose or
  // dropped, and where the gesture said they should go. `null` is "no dialog".
  // The files and the destination travel together because a drop on a folder
  // tile decides both at once (spec §3.1).
  const [pending, setPending] = useState<{ files: File[]; folderId: string | null } | null>(null)
  const openUpload = (files: File[], into: string | null = folderId) => {
    if (files.length > 0) setPending({ files, folderId: into })
  }
  // No `onUploaded`: `useUploadAsset` already invalidates `['assets', slug]`,
  // so a finished upload refreshes the listing on its own with the asset first,
  // because the API orders by upload time. A dedup's asset keeps its original
  // place — the listing is a keyset on `createdAt` and the record is unchanged
  // — and its row is what says so.
  const queue = useUploadQueue({ slug: project.slug })

  const { moveInto, canMoveInto, refusal, clearRefusal } = useMoveInto(
    project.slug,
    allFolders,
    (id) => assets.items.find((asset) => asset.id === id)?.folderId,
  )

  useBreadcrumb([{ label: 'Media' }])

  const filtered = deferredQ !== '' || type !== 'all' || shown !== 'all'
  // A folder is open — the listing is narrowed the way the search box narrows
  // one, but by a position rather than by a query, which is why it is not part
  // of `filtered`: what gets somebody out of here is the breadcrumb, not the
  // Clear filters button.
  const inFolder = folderId !== null
  const empty = assets.isSuccess && assets.items.length === 0
  /**
   * Whether there is a listing for a control to act on at all.
   *
   * `empty` is `false` while the listing failed — `isSuccess` is what makes it
   * — so keying the header and the filters off it alone drew the error state
   * under a search box, a Type and a layout that could not change anything,
   * and an Upload whose result the page had no way to show. The usage line was
   * already suppressed here; the rest of the row belongs with it.
   *
   * What it guards against is a project with nothing in it at all — not a
   * folder with nothing in it, which is why `inFolder` keeps the row on
   * screen. Without it, walking into an empty folder took the search box, the
   * Type, the layout and the Upload away and gave them back on the way out;
   * and the Upload is the one control an empty folder exists to be filled by,
   * so it is the last thing that should go missing there.
   */
  const listable = !assets.isError && !(empty && !filtered && !inFolder)

  const uploadButton = (
    <Button onClick={() => fileInput.current?.click()}>
      <Upload aria-hidden="true" />
      Upload files
    </Button>
  )

  // Built once, used wherever an upload is offered — the header while
  // `listable` and the empty state when not — so the choice is reachable
  // before a project's first upload rather than being penned inside the
  // filter row, which a brand-new project never renders.
  const uploadControls = (
    <div className="flex items-end gap-3">
      {uploadButton}
      <NewFolder slug={project.slug} parentId={folderId} />
    </div>
  )

  const listProps: AssetListProps = {
    assets: assets.items,
    onOpen: setOpen,
    hasNextPage: assets.hasNextPage,
    isFetchingNextPage: assets.isFetchingNextPage,
    onLoadMore: assets.fetchNextPage,
    busy: assets.isNarrowing,
  }

  return (
    // `min-h-full` so the target is the screen and not just the tiles: a
    // project with three files draws a grid a fifth of the way down the page,
    // and a drop into the room under it has to land somewhere. 100% of the
    // scrolling `main`'s content box, which is exactly what fits inside its
    // padding — so it never adds a scrollbar of its own.
    <DropZone
      onFiles={(files) => openUpload(files)}
      data-testid="media-drop-target"
      className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">Media</h1>
          <p className="text-sm text-muted-foreground">
            Files shared by every environment of this project.
          </p>
          {/* Reserved while the number is in flight: leaving the line out and
              putting it back is the whole header, the filters and the grid
              moving down a line the moment the listing lands. */}
          {assets.isError ? null : assets.usage ? (
            <p
              data-testid="media-usage"
              className="mt-1 text-sm text-muted-foreground tabular-nums"
            >
              {usageLine(assets.usage)}
            </p>
          ) : (
            <Skeleton data-testid="media-usage" className="mt-2 h-4 w-40" />
          )}
        </div>
        {/* The header offers the upload whenever there is a list — or a filter
            hiding one; the empty state below is the only offer when the
            project holds nothing at all, and the error state offers none. */}
        {listable ? uploadControls : null}
      </div>

      {/* Only once the project has a folder: until somebody makes one there is
          a single place for a file to be, and a "Folder path" landmark whose
          one crumb reads "All files" is a navigation with nowhere to go
          (spec §8). The condition is the project's folders rather than the
          current position — a project *with* folders shows the crumb while
          "All files" is showing too, which is what makes it the way back. */}
      {allFolders.length > 0 ? (
        <FolderBreadcrumb
          folders={allFolders}
          at={folderId}
          onNavigate={(next) => {
            clearRefusal()
            setFolderId(next)
          }}
          onMoveInto={moveInto}
          canMoveInto={canMoveInto}
          onFilesDropped={(files, into) => openUpload(files, into)}
        />
      ) : null}

      {/* The last move's refusal, if it had one — cleared the moment somebody
          walks somewhere else, since the sentence was about where they were. */}
      <MoveAlert message={refusal} />

      {/* A search box, a type and a layout over nothing at all — or over a
          listing that never arrived — are three controls that cannot change
          what is on screen. They come back with the first file, and stay while
          a filter is what emptied the page, because that is the state they are
          the way out of. */}
      {listable ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <label htmlFor="media-search" className="text-xs font-medium text-muted-foreground">
              Search by name
            </label>
            <Input
              ref={searchRef}
              id="media-search"
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              maxLength={MAX_QUERY}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="media-type" className="text-xs font-medium text-muted-foreground">
              Type
            </label>
            <NativeSelect
              id="media-type"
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
          <div className="flex flex-col gap-1">
            <label htmlFor="media-shown" className="text-xs font-medium text-muted-foreground">
              Show
            </label>
            <NativeSelect
              id="media-shown"
              value={shown}
              onChange={(event) => setShown(event.target.value as 'all' | AssetVisibility)}
            >
              <option value="all">All files</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </NativeSelect>
          </div>
          <LayoutToggle value={layout} onChange={setLayout} />
        </div>
      ) : null}

      {/* `multiple` because a folder of files is the ordinary case. Hidden
          rather than `sr-only`: the button above is the control, and a second
          tab stop would be the same thing twice. */}
      <input
        ref={fileInput}
        data-testid="media-file-input"
        type="file"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          openUpload(Array.from(event.target.files ?? []))
          // So the same file can be chosen twice in a row: a `change` only
          // fires when the value changes, and a refused file is exactly the
          // one somebody fixes and picks again.
          event.target.value = ''
        }}
      />

      {/* Above the grid and below the filters: the queue is about what is
          arriving, and what is arriving belongs in front of what is here. */}
      <UploadPanel
        rows={queue.rows}
        summary={queue.summary}
        onDismiss={queue.dismiss}
        onRetry={queue.retry}
      />

      {/* The folders directly inside the one being viewed, before the files:
          a place to go is offered before what is already here. Absent when
          there are none, rather than an empty `<ul>` a screen reader would
          announce as "list, 0 items" for no reason. */}
      {childFolders.length > 0 ? (
        <ul aria-label="Folders" className={TILE_COLUMNS}>
          {childFolders.map((folder) => (
            <li key={folder.id}>
              <FolderTile
                folder={folder}
                onOpen={(next) => {
                  clearRefusal()
                  setFolderId(next.id)
                }}
                slug={project.slug}
                folders={allFolders}
                onMoveInto={(payload) => moveInto(payload, folder.id)}
                canMoveInto={(payload) => canMoveInto(payload, folder.id)}
                onFilesDropped={(files) => openUpload(files, folder.id)}
              />
            </li>
          ))}
        </ul>
      ) : null}

      {assets.isPending ? (
        <AssetGridSkeleton label="Loading files" />
      ) : assets.isError ? (
        <ErrorState error={assets.error} onRetry={assets.refetch} />
      ) : empty && filtered ? (
        <EmptyState
          title="No files match"
          description={noMatchDescription(deferredQ, type, shown)}
          action={
            <Button
              variant="outline"
              onClick={() => {
                setQ('')
                setType('all')
                setShown('all')
                searchRef.current?.focus()
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : empty && inFolder ? (
        // A sentence about this folder rather than about the project, which
        // holds whatever is filed elsewhere: "No files yet" here would be
        // false the moment any other folder had a file in it. No action of its
        // own — `listable` is true here, so the header above is already
        // offering Upload and New folder, and a second copy would give a
        // screen reader two identically named buttons for one job.
        <EmptyState
          title="Nothing in this folder"
          description="Upload files while this folder is open and they land in it, or drop them anywhere on this page. Everything filed elsewhere is still under All files."
        />
      ) : empty ? (
        <EmptyState
          title="No files yet"
          description="Upload images, PDFs and other files here, then place them in documents from the editor. Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires."
          action={uploadControls}
        />
      ) : layout === 'grid' ? (
        <AssetGrid {...listProps} draggable />
      ) : (
        <AssetTable {...listProps} />
      )}

      {pending === null ? null : (
        <UploadDialog
          slug={project.slug}
          open
          onOpenChange={(next) => {
            if (!next) setPending(null)
          }}
          files={pending.files}
          defaultFolderId={pending.folderId}
          folders={allFolders}
          onConfirm={queue.add}
        />
      )}

      <AssetSheet
        slug={project.slug}
        asset={open}
        defaultEnv={defaultEnv}
        onOpenChange={(next) => {
          if (!next) setOpen(null)
        }}
      />
    </DropZone>
  )
}
