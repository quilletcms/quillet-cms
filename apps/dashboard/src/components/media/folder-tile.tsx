import { cn } from 'cn'
import { Folder } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { TILE_BUTTON, TILE_THUMB } from './asset-tile'

interface FolderTileProps {
  folder: FolderView
  onOpen: (folder: FolderView) => void
}

/**
 * One folder as a button, drawn in the same frame a file is (`TILE_BUTTON`
 * and `TILE_THUMB` from `asset-tile.tsx`, both of them shared rather than
 * copied) so the grid reads as one thing rather than two kinds of card glued
 * together. Named by the folder's own name — the text is the button's
 * accessible name with nothing else competing for it, unlike `AssetTile`,
 * which has a size-and-dimensions line to keep out of the name.
 */
export function FolderTile({ folder, onOpen }: FolderTileProps) {
  return (
    <button type="button" onClick={() => onOpen(folder)} className={TILE_BUTTON}>
      <div className={cn('flex items-center justify-center', TILE_THUMB)}>
        <Folder aria-hidden="true" className="size-8 text-foreground/60" />
      </div>
      <span className="truncate text-sm font-medium">{folder.name}</span>
    </button>
  )
}
