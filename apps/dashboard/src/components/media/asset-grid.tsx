import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { AssetTile } from './asset-tile'
import type { AssetView } from '@/api/hooks/assets'

export interface AssetListProps {
  assets: AssetView[]
  onOpen: (asset: AssetView) => void
  /**
   * Opens a file at full size (`FilePreviewDialog`), beside `onOpen` rather
   * than instead of it: the details and the look are two different things to
   * want, and both layouts offer both. `opener` is the button pressed, for
   * the dialog to give focus back to.
   */
  onPreview?: (asset: AssetView, opener?: HTMLElement) => void
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
  /**
   * A narrower listing is in flight and these are the files from the last one.
   * Drawn faded and `aria-busy`, rather than replaced by a skeleton: a search
   * that throws the grid away on every keystroke is a worse answer than one
   * that updates a beat late.
   */
  busy?: boolean
}

/** How wide one tile may get before another fits beside it. */
export const TILE_COLUMNS = 'grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3'

/**
 * The Media page's columns, which are wider than the picker's: a card there
 * is the file's picture first (spec §5.4), and a picture is worth the room —
 * four or five to a row on a laptop, as the mockup has them, and two on a
 * phone rather than one tall card at a time.
 */
export const PAGE_COLUMNS =
  'grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] sm:gap-4'

/** As many placeholder tiles as a first page fills at 1280 px. */
const SKELETON_TILES = 12

/**
 * The wait, drawn as the shape of what is coming (spec §9.1): tiles in the
 * real grid, under the real header.
 *
 * `aria-busy` on a polite region, so somebody listening hears that the page is
 * working rather than that it is empty. Shared by the Media page and the
 * picker, which wait for the same listing and should not wait differently.
 */
export function AssetGridSkeleton({
  label,
  count = SKELETON_TILES,
  columns = TILE_COLUMNS,
}: {
  label: string
  count?: number
  /** The grid the real tiles will fill, so the wait has their shape. */
  columns?: string
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" aria-label={label} className={columns}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="aspect-[4/3] w-full" />
      ))}
    </div>
  )
}

/** The next page, while there is one — a button, so a person asks for it. */
export function LoadMore({
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: Pick<AssetListProps, 'hasNextPage' | 'isFetchingNextPage' | 'onLoadMore'>) {
  if (!hasNextPage) return null
  return (
    <div className="flex justify-center">
      <Button variant="outline" onClick={onLoadMore} disabled={isFetchingNextPage}>
        {isFetchingNextPage ? 'Loading…' : 'Load more'}
      </Button>
    </div>
  )
}

/**
 * The Media page's tiles (spec §9.1, §5.4): a `list` of `listitem`s, each holding one button, so
 * a screen reader announces "list, 24 items" on the way in and the arrow keys
 * are the browser's own.
 */
export function AssetGrid({
  assets,
  onOpen,
  onPreview,
  busy,
  draggable,
  ...paging
}: AssetListProps & {
  /**
   * Whether a tile can be picked up and dropped into a folder. Its own prop
   * rather than part of `AssetListProps` — which `AssetTable` also takes, and
   * a table row is never a drag source (spec §10) — so a table can never
   * receive it by accident.
   */
  draggable?: boolean
}) {
  return (
    <div className="flex flex-col gap-4">
      <ul
        aria-label="Files"
        aria-busy={busy || undefined}
        className={cn(PAGE_COLUMNS, 'transition-opacity', busy && 'opacity-60')}
      >
        {assets.map((asset) => (
          <li key={asset.id}>
            <AssetTile asset={asset} onOpen={onOpen} onPreview={onPreview} draggable={draggable} />
          </li>
        ))}
      </ul>
      <LoadMore {...paging} />
    </div>
  )
}
