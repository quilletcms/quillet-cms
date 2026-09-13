import { useId } from 'react'
import { cn } from 'cn'
import { File as FileIcon, FileText, Film, Music, Type, type LucideIcon } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { extensionOf, familyOf } from '@/lib/mime'
import { assetMeta, hasPicture, TILE_WIDTH } from './asset-meta'

const ICONS: Record<string, LucideIcon> = {
  document: FileText,
  video: Film,
  audio: Music,
  font: Type,
}

/**
 * The picture, or the stand-in for one: a type icon and the extension, both
 * hidden from assistive technology because the name beside them already says
 * what the file is. Shared by the grid, the picker and the form field, so a
 * PDF looks like the same PDF everywhere.
 */
export function AssetThumb({ asset, className }: { asset: AssetView; className?: string }) {
  if (hasPicture(asset)) {
    return (
      <img
        src={variantUrl(asset, TILE_WIDTH, 'webp')}
        // Decorative here: the tile is named by the file's name, and reading
        // the alt text as well would announce the file twice.
        alt=""
        role="presentation"
        loading="lazy"
        className={cn('size-full object-contain', className)}
      />
    )
  }
  const Icon = ICONS[familyOf(asset.mime)] ?? FileIcon
  return (
    <div
      aria-hidden="true"
      className={cn('flex size-full flex-col items-center justify-center gap-1', className)}
    >
      {/* `text-foreground/70` rather than `text-muted-foreground`: muted on
          muted is 4.34:1, which axe refuses at this size and a person reads
          with effort. */}
      <Icon className="size-8 text-foreground/60" />
      <span className="text-xs font-medium text-foreground/70">{extensionOf(asset)}</span>
    </div>
  )
}

/**
 * The frame one file is drawn in, wherever it is drawn: the grid's button and
 * the picker's option. The same card either way, so a file does not change
 * shape between the page somebody browses and the dialog they choose from.
 */
export const TILE_FRAME =
  'flex w-full flex-col gap-1.5 rounded-xl border bg-card p-2 transition-colors'

interface AssetTileProps {
  asset: AssetView
  onOpen: (asset: AssetView) => void
}

/**
 * One file as a button (spec §9.1): the preview, the name, and the size and
 * dimensions under it. Named by the name and described by the meta, so a
 * screen reader hears "hero.jpg, button, 471 KB · 2400 × 1350" and not the
 * three run together as one name.
 */
export function AssetTile({ asset, onOpen }: AssetTileProps) {
  const id = useId()
  return (
    <button
      type="button"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta`}
      onClick={() => onOpen(asset)}
      className={cn(
        TILE_FRAME,
        'text-left outline-none hover:border-ring/40 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50',
      )}
    >
      <div className="aspect-[4/3] w-full overflow-hidden rounded-lg bg-muted">
        <AssetThumb asset={asset} />
      </div>
      <span id={`${id}-name`} className="truncate text-sm font-medium">
        {asset.name}
      </span>
      <span id={`${id}-meta`} className="truncate text-xs text-muted-foreground tabular-nums">
        {assetMeta(asset)}
      </span>
    </button>
  )
}
