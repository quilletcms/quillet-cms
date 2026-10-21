import { cn } from 'cn'
import { Folder } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { TILE_FRAME, TILE_HOVER, TILE_THUMB } from './asset-tile'

interface FolderTileProps {
  folder: FolderView
  onOpen: (folder: FolderView) => void
}

/**
 * One folder as a card, drawn in the same frame a file is (`TILE_FRAME` and
 * `TILE_THUMB` from `asset-tile.tsx`, both shared rather than copied) so the
 * grid reads as one thing rather than two kinds of card glued together.
 *
 * A way in and nothing else. It carried a `⋯` menu, a drop target and a drag
 * source while the Media page drew folders as tiles; that page now shows the
 * whole structure in the shell's left panel, where all three live. The asset
 * picker is the only caller left — a dialog has no panel, so it still walks
 * the library a level at a time — and the picker never wanted any of them:
 * a modal whose whole contract is "choose a file" should not carry rename,
 * move and delete for a sibling object nobody opened it to manage.
 *
 * So there is no `manageable` flag any more. It existed to turn off
 * capabilities for this one caller, and with the other caller gone the flag
 * was a switch that was never flipped.
 */
export function FolderTile({ folder, onOpen }: FolderTileProps) {
  return (
    <div
      data-testid="folder-tile"
      // `TILE_HOVER` on the wrapper rather than the button, because the
      // wrapper is what carries `TILE_FRAME`'s border and a border tint has to
      // sit on the element that has the border. It also means a pointer
      // anywhere on the card tints the whole card, which is what a file tile
      // does.
      className={cn(TILE_FRAME, TILE_HOVER)}
    >
      <button
        type="button"
        onClick={() => onOpen(folder)}
        className="flex w-full flex-col gap-1.5 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className={cn('flex items-center justify-center', TILE_THUMB)}>
          <Folder aria-hidden="true" className="size-8 text-foreground/60" />
        </div>
        <span className="truncate text-sm font-medium">{folder.name}</span>
      </button>
    </div>
  )
}
