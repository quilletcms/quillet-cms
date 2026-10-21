import { cn } from '@/lib/utils'
import { MARK, MARK_INK, gradientLine } from './mark'

const line = gradientLine()

/**
 * The Quillet mark: a Q with a nib for a tail, drawn from the numbers in
 * `mark.ts` so it is the same shape the browser tab shows.
 *
 * Always decorative. It carries the product's identity and never its name — a
 * screen reader that announced "Quillet" twice, once for the picture and once
 * for the word beside it, would be reading a logo as two things. Every caller
 * pairs it with text: `QuilletLogo` below, or a label of its own.
 *
 * The tile's two colours come from the palette's `--brand` and `--brand-2`,
 * which hold `MARK.gradient`'s own hex pair: the screen reads them through the
 * stylesheet and the files in `public/` cannot, so the value is written in
 * both places and the two are kept equal on purpose. Going through the
 * properties rather than importing the constants is what lets a future theme
 * repaint the tile without touching the geometry. The ink is the constant,
 * because white is white in either theme and the glyph needs every hundredth
 * of contrast it can get against the tile.
 *
 * `id` exists because a gradient is referenced by id, and a screen showing the
 * mark twice would otherwise repeat one. Every copy is identical, so a repeat
 * is harmless, but a caller that cares can name its own.
 */
export function QuilletMark({ className, id = 'q-grad' }: { className?: string; id?: string }) {
  return (
    <svg
      viewBox={`0 0 ${MARK.size} ${MARK.size}`}
      aria-hidden="true"
      focusable="false"
      className={cn('size-6 shrink-0', className)}
    >
      <defs>
        {/*
          User space rather than each shape's bounding box: the slit is stroked
          with this same gradient, and only a shared coordinate space makes it
          pick up the tile's colour *at that point*, so the cut disappears into
          the nib's background instead of drawing a line of its own.
        */}
        <linearGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          x1={line.x1}
          y1={line.y1}
          x2={line.x2}
          y2={line.y2}
        >
          <stop offset="0" stopColor="var(--brand)" />
          <stop offset="1" stopColor="var(--brand-2)" />
        </linearGradient>
      </defs>
      <rect width={MARK.size} height={MARK.size} rx={MARK.tileRadius} fill={`url(#${id})`} />
      <circle
        cx={MARK.ring.cx}
        cy={MARK.ring.cy}
        r={MARK.ring.r}
        fill="none"
        stroke={MARK_INK}
        strokeWidth={MARK.ring.stroke}
      />
      <path d={MARK.nib} fill={MARK_INK} />
      <line
        x1={MARK.slit.x1}
        y1={MARK.slit.y1}
        x2={MARK.slit.x2}
        y2={MARK.slit.y2}
        stroke={`url(#${id})`}
        strokeWidth={MARK.slit.width}
        strokeLinecap="round"
      />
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
 *
 * `markId` is the mark's `id`, for a screen that draws two logos and hides one
 * with CSS: a gradient inside a `display: none` subtree paints nothing, so a
 * shared id would leave the visible tile blank whenever the hidden copy came
 * first.
 */
export function QuilletLogo({
  className,
  markClassName,
  markId,
}: {
  className?: string
  markClassName?: string
  markId?: string
}) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <QuilletMark className={markClassName} id={markId} />
      <span className="font-heading text-base font-semibold tracking-tight">Quillet</span>
    </span>
  )
}
