import { useDeferredValue, useRef, useState } from 'react'
import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { Upload } from 'lucide-react'
import { z } from 'zod'
import { useAsset, useAssets, type AssetView } from '@/api/hooks/assets'
import { useFolders } from '@/api/hooks/folders'
import {
  AssetGrid,
  AssetGridSkeleton,
  PAGE_COLUMNS,
  type AssetListProps,
} from '@/components/media/asset-grid'
import { noMatchDescription } from '@/components/media/asset-meta'
import { AssetSheet } from '@/components/media/asset-sheet'
import { AssetTable } from '@/components/media/asset-table'
import { FilePreviewDialog } from '@/components/media/file-preview-dialog'
import { FolderBreadcrumb } from '@/components/media/folder-breadcrumb'
import { FolderNav } from '@/components/media/folder-nav'
import { LayoutToggle } from '@/components/media/layout-toggle'
import { MoveAlert } from '@/components/media/move-alert'
import { PageHeader } from '@/components/page-header'
import { UploadDialog } from '@/components/media/upload-dialog'
import { UploadPanel } from '@/components/media/upload-panel'
import { useLayoutChoice } from '@/components/media/use-layout-choice'
import { useMoveInto } from '@/components/media/use-move-into'
import { useUploadQueue } from '@/components/media/use-upload-queue'
import { type AssetVisibility } from '@/components/media/visibility-toggle'
import { SidebarSlot } from '@/components/shell/slots'
import { useBreadcrumb, useShellPanel } from '@/components/shell/use-shell-slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { formatBytes } from '@/lib/format-bytes'
import { TYPE_FILTERS, type TypeFilter } from '@/lib/mime'

const shell = getRouteApi('/_app/p/$project')

/**
 * The file whose details are open, by id.
 *
 * In the address rather than in component state for the reason the open
 * folder on the Content route is: a file somebody is looking at becomes a
 * link they can send, it survives a reload, and the upload queue's Review has
 * somewhere to point at.
 *
 * Anything else — a hand-edited id, a link to a file since deleted — is read
 * as no file at all rather than refused: a refusal throws into the route's
 * error boundary, and "Something went wrong" over the whole screen is a worse
 * answer to a bad address than the listing the sheet would have opened over.
 *
 * Anything at all is accepted on the way in, because the router's search
 * parser decodes anything JSON-shaped before this runs: `?asset=123` arrives
 * as a number, `?asset=null` as `null`. `z.custom` with no check is how that
 * is said without loosening the *type* — the input stays `string | undefined`
 * for every `search={…}` in the app.
 */
const search = z.object({
  asset: z
    .custom<string | undefined>()
    .optional()
    .transform((id) => (typeof id === 'string' && id !== '' ? id : undefined)),
})

export const Route = createFileRoute('/_app/p/$project/media')({
  validateSearch: search,
  component: MediaPage,
})

/** The API caps `q` at 100 characters; sending more is a 422 about nothing. */
const MAX_QUERY = 100

/** `1.2 GB of 5 GB used`, or `1.2 GB used` where nothing bounds it (spec §9.1). */
function usageLine(usage: { bytes: number; quotaBytes: number | null }): string {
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
  const { asset: openId } = Route.useSearch()
  const navigate = useNavigate()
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
  // Which file's sheet is open is `?asset=`; this is only the view whoever
  // opened it was already holding — a tile, or a queue row's existing file —
  // so the sheet draws from it at once rather than on a skeleton.
  const [handed, setHanded] = useState<AssetView | null>(null)
  // An address that came from somewhere else arrives with an id and nothing
  // else, so the file is fetched by it. An id that names nothing resolves to
  // nothing, the sheet stays shut, and the listing behind it is the answer.
  const named = useAsset(project.slug, openId ?? '', {
    enabled: openId !== undefined && handed?.id !== openId,
  })
  const open = openId === undefined ? null : handed?.id === openId ? handed : (named.data ?? null)

  /** Opens a file's details, and says so in the address. */
  const openSheet = (asset: AssetView) => {
    setHanded(asset)
    void navigate({ to: '.', search: (was) => ({ ...was, asset: asset.id }), replace: true })
  }

  /** Closes them, leaving `?env=` and anything else in the address alone. */
  const closeSheet = () => {
    setHanded(null)
    void navigate({ to: '.', search: (was) => ({ ...was, asset: undefined }), replace: true })
  }

  // The file open at full size, or `null`. Component state rather than the
  // address, unlike the sheet: a look at a file is not somewhere to send
  // anybody, and the one dialog serves the tiles, the rows and the sheet.
  const [previewing, setPreviewing] = useState<AssetView | null>(null)
  // The button that opened it, for focus to go back to — kept beside the file
  // rather than read off `document.activeElement`, which Safari and Firefox
  // never move to a clicked button.
  const [previewOpener, setPreviewOpener] = useState<HTMLElement | null>(null)

  /** Opens a file at full size, remembering what to give focus back to. */
  const openPreview = (asset: AssetView, opener?: HTMLElement) => {
    setPreviewOpener(opener ?? null)
    setPreviewing(asset)
  }

  const searchRef = useRef<HTMLInputElement>(null)
  // The folder a pending upload would land in, or `null` for no dialog. Only a
  // destination: the dialog opens empty and the files are chosen inside it, so
  // this page never holds a `File` and never starts an upload of its own.
  const [uploadInto, setUploadInto] = useState<string | null | undefined>(undefined)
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
  useShellPanel('Media')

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

  // The page's one primary (spec §5.4). Built once, used wherever an upload is
  // offered — the header while `listable` and the empty state when not — so
  // the choice is reachable before a project's first upload rather than being
  // penned inside the filter row, which a brand-new project never renders.
  const uploadButton = (
    <Button onClick={() => setUploadInto(folderId)}>
      <Upload aria-hidden="true" />
      Upload files
    </Button>
  )

  const listProps: AssetListProps = {
    assets: assets.items,
    onOpen: openSheet,
    onPreview: openPreview,
    hasNextPage: assets.hasNextPage,
    isFetchingNextPage: assets.isFetchingNextPage,
    onLoadMore: assets.fetchNextPage,
    busy: assets.isNarrowing,
  }

  return (
    // `min-h-full` is 100% of the page area's content box inside `main`,
    // which is exactly what fits inside its padding — so it never adds a
    // scrollbar of its own.
    <div className="flex min-h-full w-full flex-col gap-6">
      <PageHeader
        title="Media"
        description={
          <>
            Files shared by every environment.
            {/* The usage finishes the sentence (spec §5.4). Held by a
                placeholder while the number is in flight, so the line does
                not change length under somebody reading it. The skeleton's
                own look on a `<span>`, because the primitive is a `<div>` and
                this sits inside the header's paragraph. */}
            {assets.isError ? null : assets.usage ? (
              <span data-testid="media-usage" className="tabular-nums">
                {` ${usageLine(assets.usage)}.`}
              </span>
            ) : (
              <span
                data-testid="media-usage"
                data-slot="skeleton"
                className="ml-1 inline-block h-3.5 w-32 animate-pulse rounded-md bg-muted align-middle"
              />
            )}
          </>
        }
        // The header offers the upload whenever there is a list — or a filter
        // hiding one; the empty state below is the only offer when the
        // project holds nothing at all, and the error state offers none.
        actions={listable ? uploadButton : undefined}
      />

      {/* Only once the project has a folder: until somebody makes one there is
          a single place for a file to be, and a "Folder path" landmark whose
          one crumb reads "All files" is a navigation with nowhere to go
          (spec §8). The condition is the project's folders rather than the
          current position — a project *with* folders shows the crumb while
          "All files" is showing too, which is what makes it the way back. */}
      {/* The project's folder structure, in the shell's panel — the same
          portal the Content route mounts its document tree through. The
          content area below is only ever content. */}
      <SidebarSlot>
        <FolderNav
          slug={project.slug}
          folders={allFolders}
          at={folderId}
          onNavigate={(next) => {
            clearRefusal()
            setFolderId(next)
          }}
          onMoveInto={moveInto}
          canMoveInto={canMoveInto}
        />
      </SidebarSlot>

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
          {/* What is shown and how, kept together on the right (spec §5.4),
              where they stay when the row wraps. */}
          <div className="ml-auto flex items-end gap-3">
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
        </div>
      ) : null}

      {/* Above the grid and below the filters: the queue is about what is
          arriving, and what is arriving belongs in front of what is here. */}
      <UploadPanel
        rows={queue.rows}
        summary={queue.summary}
        onDismiss={queue.dismiss}
        onRetry={queue.retry}
        onUseExisting={queue.useExisting}
        onReview={openSheet}
      />

      {assets.isPending ? (
        <AssetGridSkeleton label="Loading files" columns={PAGE_COLUMNS} />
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
        // own — `listable` is true here, so the page header is already
        // offering Upload files and the panel New folder, and a second copy
        // would give a screen reader two identically named buttons for one
        // job.
        <EmptyState
          title="Nothing in this folder"
          description="Upload files while this folder is open and they land in it, or drop them anywhere on this page. Everything filed elsewhere is still under All files."
        />
      ) : empty ? (
        <EmptyState
          title="No files yet"
          description="Upload images, PDFs and other files here, then place them in documents from the editor. Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires."
          action={uploadButton}
        />
      ) : layout === 'grid' ? (
        <AssetGrid {...listProps} draggable />
      ) : (
        <AssetTable {...listProps} />
      )}

      {uploadInto === undefined ? null : (
        <UploadDialog
          slug={project.slug}
          open
          onOpenChange={(next) => {
            if (!next) setUploadInto(undefined)
          }}
          defaultFolderId={uploadInto}
          folders={allFolders}
          onConfirm={queue.add}
        />
      )}

      <AssetSheet
        slug={project.slug}
        asset={open}
        defaultEnv={defaultEnv}
        onOpenChange={(next) => {
          if (!next) closeSheet()
        }}
        onPreview={openPreview}
      />

      {/* Beside the sheet rather than inside it: the sheet keeps its file and
          its form while this is open over it, and is as it was when this
          closes. */}
      <FilePreviewDialog
        asset={previewing}
        opener={previewOpener}
        onOpenChange={(next) => {
          if (!next) setPreviewing(null)
        }}
      />
    </div>
  )
}
