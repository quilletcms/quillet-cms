import { cn } from 'cn'
import { Folder } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { TILE_FRAME } from './asset-tile'

interface FolderTileProps {
  folder: FolderView
  onOpen: (folder: FolderView) => void
}

/**
 * One folder as a button, drawn in the same frame a file is (`TILE_FRAME`
 * from `asset-tile.tsx`) so the grid reads as one thing rather than two kinds
 * of card glued together. Named by the folder's own name — the text is the
 * button's accessible name with nothing else competing for it, unlike
 * `AssetTile`, which has a size-and-dimensions line to keep out of the name.
 */
export function FolderTile({ folder, onOpen }: FolderTileProps) {
  return (
    <button
      type="button"
      onClick={() => onOpen(folder)}
      className={cn(
        TILE_FRAME,
        'text-left outline-none hover:border-ring/40 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50',
      )}
    >
      <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
        <Folder aria-hidden="true" className="size-8 text-foreground/60" />
      </div>
      <span className="truncate text-sm font-medium">{folder.name}</span>
    </button>
  )
}
