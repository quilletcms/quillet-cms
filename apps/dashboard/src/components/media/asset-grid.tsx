import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { AssetTile } from './asset-tile'
import type { AssetView } from '@/api/hooks/assets'

export interface AssetListProps {
  assets: AssetView[]
  onOpen: (asset: AssetView) => void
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
 * The tiles (spec §9.1): a `list` of `listitem`s, each holding one button, so
 * a screen reader announces "list, 24 items" on the way in and the arrow keys
 * are the browser's own.
 */
export function AssetGrid({ assets, onOpen, busy, ...paging }: AssetListProps) {
  return (
    <div className="flex flex-col gap-4">
      <ul
        aria-label="Files"
        aria-busy={busy || undefined}
        className={cn(TILE_COLUMNS, 'transition-opacity', busy && 'opacity-60')}
      >
        {assets.map((asset) => (
          <li key={asset.id}>
            <AssetTile asset={asset} onOpen={onOpen} />
          </li>
        ))}
      </ul>
      <LoadMore {...paging} />
    </div>
  )
}
