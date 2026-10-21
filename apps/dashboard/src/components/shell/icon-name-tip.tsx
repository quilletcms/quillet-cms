import { useState, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { BELOW_XL, useMediaQuery } from '@/lib/use-media-query'

/**
 * A page-bar button's name as a tooltip, while the button shows its icon alone
 * (below 1280 px, where its words are `max-xl:sr-only`).
 *
 * Only then: wider, the words are on the button, and a tooltip repeating them
 * would only be one more thing over the page. The button keeps its name
 * either way, because the words are hidden rather than removed — the tooltip
 * is for the pointer, the name for everything that reads names.
 *
 * The tooltip is always rendered and only its opening depends on the width.
 * Wrapping the trigger below the breakpoint and not above it made it a
 * different element tree on each side, so React remounted the button as the
 * window crossed 1280 px and the focus on it was lost. Controlled rather than
 * gated with `open={false}` alone, so it opens on the hover or the focus it
 * would have opened on anyway, and never switches between controlled and not.
 *
 * `children` is the trigger, already a button (or a Radix trigger rendering
 * one): it is composed through `asChild`, so it stays the one element.
 */
export function IconNameTip({ name, children }: { name: string; children: ReactNode }) {
  const compact = useMediaQuery(BELOW_XL)
  const [open, setOpen] = useState(false)
  return (
    // Its own provider, as `FallbackBadge` carries one: there is none at the
    // root, and a `Tooltip` without one never opens.
    <TooltipProvider>
      <Tooltip open={compact && open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
