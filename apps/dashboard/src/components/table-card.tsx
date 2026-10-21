import type { ComponentProps } from 'react'
import { cn } from 'cn'

/**
 * The index table's three shared pieces (spec §3.5, §3.6): the card it sits
 * in, its muted header row, and the class of a cell only a wide window draws.
 *
 * One module because nine tables follow the same phone rule — below 640 px
 * the header row and the secondary columns go, and the first cell carries
 * them on one muted line — and nine copies of it had already started to be
 * spelled two ways. What differs per table stays with the table: the colour
 * of the header's words (`text-on-muted` where the rows tint on hover too),
 * `whitespace-nowrap` on dates, `align-top` beside a cell that wraps.
 */

/**
 * The card a table scrolls inside. `relative`, so the scroller is the
 * containing block for the `sr-only` text inside it: that is positioned
 * absolutely, and without a positioned ancestor it was laid out against the
 * page — which put the webhooks table's Actions label 80 px past the right
 * edge of a 1024 px window and gave the whole settings page a horizontal
 * scrollbar, while the table itself scrolled quietly inside its box.
 */
export function TableCard({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('relative overflow-x-auto rounded-xl border bg-card', className)}
      {...props}
    />
  )
}

/**
 * The muted header row, drawn from 640 px only: a phone's row is stacked,
 * and column headings over one column would label nothing. The words' colour
 * is the caller's.
 */
export function TableHead({ className, ...props }: ComponentProps<'thead'>) {
  return (
    <thead
      className={cn('hidden border-b bg-muted/40 text-xs sm:table-header-group', className)}
      {...props}
    />
  )
}

/** A cell only a wide window draws; below 640 px its value is on the first cell's muted line. */
export const WIDE_CELL = 'hidden px-4 py-3 sm:table-cell'
