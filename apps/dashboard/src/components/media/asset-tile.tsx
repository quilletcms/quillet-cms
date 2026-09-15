import { useId } from 'react'
import { cn } from 'cn'
import { File as FileIcon, FileText, Film, Music, Type, type LucideIcon } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { Badge } from '@/components/ui/badge'
import { extensionOf, familyOf } from '@/lib/mime'
import { assetMeta, hasPicture, isPrivate, TILE_WIDTH } from './asset-meta'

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
      {/* `text-on-muted` rather than `text-muted-foreground`: this sits on
          `bg-muted`, where that pairing measures 4.35:1. The token carries the
          measurement (styles.css). The icon keeps `foreground/60` — 5.11:1,
          and a glyph owes 3:1 rather than 4.5:1 anyway. */}
      <Icon className="size-8 text-foreground/60" />
      <span className="text-xs font-medium text-on-muted">{extensionOf(asset)}</span>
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

/**
 * The frame plus what a tile that is a *button* adds: left-aligned text, the
 * hover tint and the focus ring. The picker's option is not one — it is
 * selected rather than pressed, and marks itself with a `primary` border and
 * ring — so it takes `TILE_FRAME` alone and states its own.
 *
 * Shared by `AssetTile` and `FolderTile` because the design intent is that a
 * folder and a file read as the same card: two copies of these classes is two
 * things that can drift apart, and nothing but the eye would notice.
 */
export const TILE_BUTTON = `${TILE_FRAME} text-left outline-none hover:border-ring/40 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50`

/**
 * The box above the name: the picture of a file, or the icon standing in for
 * one — and, on a folder tile, the folder glyph. Whoever draws it adds what
 * they need around it (`relative` for the private badge, `flex` to centre a
 * glyph) and keeps the shape, which is the part that has to match.
 */
export const TILE_THUMB = 'aspect-[4/3] w-full overflow-hidden rounded-lg bg-muted'

/**
 * The corner mark on a private file, for the two surfaces that draw a file as
 * a picture card. Nothing marks a public one: public is the norm, and a badge
 * on every card is a badge that says nothing.
 *
 * Positioned absolutely, so whatever renders it owns a `relative` box — and it
 * is never the accessible name of anything: the word reaches assistive
 * technology through `assetMeta`, and a second copy here would announce every
 * private file twice.
 */
export function PrivateBadge({ asset }: { asset: AssetView }) {
  if (!isPrivate(asset)) return null
  return (
    <Badge variant="secondary" className="absolute right-1.5 top-1.5">
      Private
    </Badge>
  )
}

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
      className={TILE_BUTTON}
    >
      <div className={cn('relative', TILE_THUMB)}>
        <AssetThumb asset={asset} />
        <PrivateBadge asset={asset} />
      </div>
      <span id={`${id}-name`} className="truncate text-sm font-medium">
        {asset.name}
      </span>
      {/* The tile tints itself `bg-muted/50` on hover, so this line is on a
          muted surface for as long as a pointer is on the file it describes. */}
      <span id={`${id}-meta`} className="truncate text-xs text-on-muted tabular-nums">
        {assetMeta(asset)}
      </span>
    </button>
  )
}
