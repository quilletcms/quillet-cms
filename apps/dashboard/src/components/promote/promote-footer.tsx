import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type Role = NonNullable<components['schemas']['ProjectView']['role']>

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
 * What a selection can be turned into, pinned under the table (§9.5).
 *
 * Sticky to the bottom of the scrolling page, and bounded by the section the
 * page puts it in with the table (spec §5.6): it stays in reach down a long
 * comparison, comes to rest in the flow under the last row, and never rides
 * over what follows the comparison. Inside the page's column, so it is as
 * wide as the table it acts on.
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
  // here, for the reason the Keys link is absent rather than disabled.
  if (role === 'viewer') {
    return (
      <div
        data-slot="promote-footer"
        className="sticky bottom-0 rounded-xl border bg-background/95 p-4 text-sm text-muted-foreground shadow-sm backdrop-blur"
      >
        {copy.promote.viewersCanCompare}
      </div>
    )
  }

  return (
    <div
      data-slot="promote-footer"
      className="sticky bottom-0 flex flex-wrap items-center gap-4 rounded-xl border bg-background/95 p-4 shadow-sm backdrop-blur"
    >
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
  )
}
