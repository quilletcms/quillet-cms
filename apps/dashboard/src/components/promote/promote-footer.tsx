import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { cn } from 'cn'
import { CONTENT_ID } from '@/components/shell/skip-link'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type Role = NonNullable<components['schemas']['ProjectView']['role']>

/**
 * How wide the Promote page is, which the footer shares (spec §5.6).
 *
 * One constant for both because the footer is not inside the page's box when
 * it is drawn — it is pinned to the bottom of the window — so the only thing
 * that keeps it lined up with the table it acts on is the two of them agreeing
 * on this class.
 */
export const PROMOTE_WIDTH = 'max-w-5xl'

interface PromoteFooterProps {
  /** The target, named by everything in here (§9.10). */
  to: string
  /** How many rows are selected, which is what the button promotes. */
  count: number
  publish: boolean
  onPublish: (next: boolean) => void
  onClear: () => void
  /**
   * The role, once it is known — `undefined` while it is not.
   *
   * The controls are absent for a **known** viewer and present for a role
   * nobody could work out (R31): hiding an editor's own footer because a read
   * failed is a worse mistake than offering a button the API will refuse.
   */
  role: Role | undefined
  onPromote: () => void
}

/**
 * What a selection can be turned into, pinned to the bottom of the page (§9.5).
 *
 * The button counts rather than naming a verb, because a promotion of fourteen
 * documents and a promotion of one are different decisions and only the number
 * says which this is.
 *
 * At zero it refuses with `aria-disabled` rather than `disabled`: a disabled
 * button cannot be reached, and a button nobody can reach cannot say why it is
 * unavailable. The reason is rendered whatever the count, and revealed by
 * `hidden`, so it is a sentence that was always there rather than one that
 * appears at the moment it is needed and is therefore never announced.
 */
export function PromoteFooter({
  to,
  count,
  publish,
  onPublish,
  onClear,
  role,
  onPromote,
}: PromoteFooterProps) {
  const reasonId = useId()
  const publishId = useId()
  const helpId = useId()
  const empty = count === 0

  // In place of the footer, not over it: a viewer is told what they may do
  // here, for the reason the Keys tab is absent rather than disabled.
  if (role === 'viewer') {
    return (
      <Pinned>
        <div className="rounded-xl border bg-background/95 p-4 text-sm text-muted-foreground shadow-sm backdrop-blur">
          {copy.promote.viewersCanCompare}
        </div>
      </Pinned>
    )
  }

  return (
    <Pinned>
      <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-background/95 p-4 shadow-sm backdrop-blur">
        <div className="flex flex-col gap-1">
          <Button
            type="button"
            aria-disabled={empty || undefined}
            aria-describedby={empty ? reasonId : undefined}
            onClick={() => {
              if (!empty) onPromote()
            }}
          >
            {copy.promote.promoteCount(count)}
          </Button>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id={publishId}
              checked={publish}
              aria-describedby={helpId}
              onCheckedChange={(next) => onPublish(next === true)}
            />
            <label htmlFor={publishId} className="text-sm">
              {copy.promote.publishAfter}
            </label>
          </div>
          <p id={helpId} className="text-xs text-muted-foreground">
            {copy.promote.publishAfterHelp(to)}
          </p>
        </div>

        <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={onClear}>
          {copy.promote.clearSelection}
        </Button>

        {/* Always rendered, so the reason the button refuses is not a sentence
            that only exists while it is true. */}
        <p id={reasonId} hidden={!empty} className="w-full text-xs text-muted-foreground">
          {copy.promote.selectAtLeastOne}
        </p>
      </div>
    </Pinned>
  )
}

/**
 * The footer's place: the bottom of the window, inside the page's width, with
 * the end of the page kept clear of it (spec §5.6).
 *
 * Pinned to the window rather than sticky in the page's flow, so it stays in
 * reach however long the table is and lines up with the page whatever the
 * page's own height. What it would then cover is answered by the scrolling
 * area: while the footer is up, that area gets bottom padding of exactly the
 * footer's height, so the last row always scrolls clear of it.
 *
 * The band across the window is `pointer-events-none`: only the card takes a
 * click, and the margins either side of it are still the page underneath.
 * It mounts with the footer and unmounts with it, so the padding goes when
 * the footer does and the next page is not left with a gap at its end.
 */
function Pinned({ children }: { children: ReactNode }) {
  const band = useRef<HTMLDivElement>(null)
  useClearance(band)
  return (
    <div
      ref={band}
      data-slot="promote-footer"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-10 px-6 pb-4"
    >
      <div className={cn('pointer-events-auto mx-auto w-full', PROMOTE_WIDTH)}>{children}</div>
    </div>
  )
}

/**
 * Pads the shell's scrolling `main` by the band's height, and follows it.
 *
 * Measured rather than a fixed number because the footer's height is not
 * fixed: it wraps onto more lines in a narrow window, and a viewer's is one
 * sentence. Set on `main` because that is what scrolls; the padding is
 * written straight onto it, since the shell owns that element and nothing in
 * React sets its style for this to fight with.
 */
function useClearance(band: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = band.current
    const scroller = element?.closest<HTMLElement>(`#${CONTENT_ID}`)
    if (!element || !scroller) return
    const fit = () => {
      scroller.style.paddingBottom = `${element.offsetHeight}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => {
      observer.disconnect()
      scroller.style.paddingBottom = ''
    }
  }, [band])
}
