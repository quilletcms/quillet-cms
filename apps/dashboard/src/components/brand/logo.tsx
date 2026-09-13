import { cn } from '@/lib/utils'
import { MARK_SIZE, NIB_PATH, SLIT, TILE_RADIUS, VENT } from './mark'

/**
 * The Quillet mark: a nib on a tile, drawn from the numbers in `mark.ts` so it
 * is the same shape the browser tab shows.
 *
 * Always decorative. It carries the product's identity and never its name — a
 * screen reader that announced "Quillet" twice, once for the picture and once
 * for the word beside it, would be reading a logo as two things. Every caller
 * pairs it with text: `QuilletLogo` below, or a label of its own.
 *
 * The colours are the palette's `--brand` tokens rather than the hex values,
 * so the mark on screen follows a theme change that a file in `public/` cannot.
 */
export function QuilletMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${MARK_SIZE} ${MARK_SIZE}`}
      aria-hidden="true"
      focusable="false"
      className={cn('size-6 shrink-0', className)}
    >
      <rect width={MARK_SIZE} height={MARK_SIZE} rx={TILE_RADIUS} fill="var(--brand)" />
      <path d={NIB_PATH} fill="var(--brand-foreground)" />
      <path
        d={`M${SLIT.x1} ${SLIT.y1}L${SLIT.x2} ${SLIT.y2}`}
        stroke="var(--brand)"
        strokeWidth={SLIT.width}
        strokeLinecap="round"
      />
      <circle cx={VENT.x} cy={VENT.y} r={VENT.r} fill="var(--brand)" />
    </svg>
  )
}

/**
 * The mark and the word together — what a person looks at to know which
 * application they are in.
 *
 * The wordmark is live text in the dashboard's own face rather than a drawn
 * path: it is selectable, it scales with the rest of the type, and it is what
 * gives a link wrapped around this logo its accessible name. A picture of the
 * word would need alt text saying the word, which is the same word twice.
 */
export function QuilletLogo({
  className,
  markClassName,
}: {
  className?: string
  markClassName?: string
}) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <QuilletMark className={markClassName} />
      <span className="font-heading text-base font-semibold tracking-tight">Quillet</span>
    </span>
  )
}
