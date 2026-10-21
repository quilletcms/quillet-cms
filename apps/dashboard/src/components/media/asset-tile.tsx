import { useId } from 'react'
import { cn } from 'cn'
import { File as FileIcon, FileText, Film, Music, Type, type LucideIcon } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { Badge } from '@/components/ui/badge'
import { extensionOf, familyOf } from '@/lib/mime'
import { assetMeta, hasPicture, isPrivate, TILE_WIDTH } from './asset-meta'
import { PreviewFileButton } from './preview-file-button'
import { useDragSource } from './use-drag-move'

const ICONS: Record<string, LucideIcon> = {
  document: FileText,
  video: Film,
  audio: Music,
  font: Type,
}

/**
 * The stand-in for a picture: a type icon and the extension, both hidden from
 * assistive technology because whatever draws this is already named by the
 * file's name.
 *
 * Takes a mime and a name rather than an `AssetView`, so the upload dialog can
 * draw a file that does not exist on the server yet with the same glyph the
 * grid will draw it with once it does.
 */
export function TypeGlyph({
  mime,
  name,
  className,
}: {
  mime: string
  name: string
  className?: string
}) {
  const Icon = ICONS[familyOf(mime)] ?? FileIcon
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
      <span className="text-xs font-medium text-on-muted">{extensionOf({ name, mime })}</span>
    </div>
  )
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
  return <TypeGlyph mime={asset.mime} name={asset.name} className={className} />
}

/**
 * The frame the picker draws one file in: a padded card, the picture inset in
 * it. The Media page's own tile is a card of its own (`TILE_BUTTON`) — the
 * picture edge to edge with the name under it (spec §5.4) — while the picker,
 * the folder tile and the upload row are unchanged by the redesign and keep
 * this one.
 */
export const TILE_FRAME =
  'flex w-full flex-col gap-1.5 rounded-xl border bg-card p-2 transition-colors'

/**
 * How a tile answers a pointer, as one string both kinds of card use.
 *
 * Extracted out of `TILE_BUTTON` because it had already drifted. `FolderTile`
 * shared that whole constant until the tile was split into a wrapper and an
 * inner button — a button cannot nest inside a button, and the delete
 * affordance has to be a sibling — after which a file card tinted its border
 * on hover and a folder card did not. This is the half that genuinely has to
 * match, so it is the half that is shared.
 *
 * It goes on whichever element owns the border: `AssetTile`'s button, and
 * `FolderTile`'s *wrapper* rather than its inner button, so a pointer anywhere
 * on the folder card tints the whole of it the way it does on a file card.
 */
export const TILE_HOVER = 'hover:border-ring/40 hover:bg-muted/50'

/**
 * One file on the Media page as a card (spec §5.4): a 4:3 picture running to
 * the card's edges, and the name and size under it. `overflow-hidden` is what
 * rounds the picture's top corners with the card's.
 *
 * `AssetTile` is its only consumer. The picker's option is not a button in
 * this sense — it is selected rather than pressed, and marks itself with a
 * `primary` border and ring — so it keeps `TILE_FRAME` and states its own.
 */
export const TILE_BUTTON = `flex w-full flex-col overflow-hidden rounded-xl border bg-card transition-colors ${TILE_HOVER} text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50`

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
  /** Whether this tile can be picked up and dropped into a folder. */
  draggable?: boolean
  /** Opens the file at full size; absent, the tile has no Preview button. */
  onPreview?: (asset: AssetView, opener?: HTMLElement) => void
}

/**
 * One file as a button (spec §9.1): the preview, the name, and the size and
 * dimensions under it. Named by the name and described by the meta, so a
 * screen reader hears "hero.jpg, button, 471 KB · 2400 × 1350" and not the
 * three run together as one name.
 *
 * With `onPreview`, a second button in the picture's corner opens the file at
 * full size; the tile itself still opens the details, as it always has.
 */
export function AssetTile({ asset, onOpen, draggable = false, onPreview }: AssetTileProps) {
  const id = useId()
  const source = useDragSource({ kind: 'asset', id: asset.id })
  const tile = (
    <button
      type="button"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta`}
      onClick={() => onOpen(asset)}
      // The tint again from the wrapper's group, for while the pointer is on
      // the Preview button beside it: that button is a sibling, so hovering it
      // is not hovering this, and the card the pointer is plainly on would
      // otherwise go dark under it. Inert without a wrapper.
      className={cn(
        TILE_BUTTON,
        'group-hover/file:border-ring/40 group-hover/file:bg-muted/50',
        draggable && source.active && 'opacity-50',
      )}
      {...(draggable ? source.props : {})}
    >
      {/* The thumb's shape without its rounding: the card's own corners
          clip it, and a picture inset in a second rounded box was the
          picker's look, not this page's. */}
      <div className={cn('relative', TILE_THUMB, 'rounded-none')}>
        <AssetThumb asset={asset} />
        <PrivateBadge asset={asset} />
      </div>
      <span className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
        <span id={`${id}-name`} className="truncate text-sm font-medium">
          {asset.name}
        </span>
        {/* The tile tints itself `bg-muted/50` on hover, so this line is on a
            muted surface for as long as a pointer is on the file it describes. */}
        <span id={`${id}-meta`} className="truncate text-xs text-on-muted tabular-nums">
          {assetMeta(asset)}
        </span>
      </span>
    </button>
  )
  if (!onPreview) return tile
  return (
    // The Preview button is the tile's sibling, laid over its picture: inside
    // the tile it would be a button in a button. The box it sits in has the
    // picture's shape and lets every pointer through but the button's own, so
    // a click or a drag anywhere else on the picture is still the tile's.
    // Bottom right, clear of the private badge in the top right.
    <div className="group/file relative">
      {tile}
      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/3]">
        <PreviewFileButton
          asset={asset}
          onPreview={onPreview}
          className="pointer-events-auto absolute right-2 bottom-2"
        />
      </div>
    </div>
  )
}
