import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { BELOW_MD, useMediaQuery } from '@/lib/use-media-query'

/**
 * A page-bar button's name as a tooltip, while the button shows its icon alone
 * (below 768 px, where its words are `sr-only`).
 *
 * Only then: wider, the words are on the button, and a tooltip repeating them
 * would only be one more thing over the page. The button keeps its name
 * either way, because the words are hidden rather than removed — the tooltip
 * is for the pointer, the name for everything that reads names.
 *
 * `children` is the trigger, already a button (or a Radix trigger rendering
 * one): it is composed through `asChild`, so it stays the one element.
 */
export function IconNameTip({ name, children }: { name: string; children: ReactNode }) {
  const compact = useMediaQuery(BELOW_MD)
  if (!compact) return children
  return (
    // Its own provider, as `FallbackBadge` carries one: there is none at the
    // root, and a `Tooltip` without one never opens.
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
