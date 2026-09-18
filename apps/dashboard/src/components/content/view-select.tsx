import { NativeSelect } from '@/components/ui/native-select'
import { VIEW_LABEL, VIEWS, type WorkQueueView } from '@/lib/work-queue-view'

/** All content is the absence of a view, so the control needs a value for it. */
const ALL = 'all'

interface ViewSelectProps {
  value: WorkQueueView | undefined
  onChange: (view: WorkQueueView | undefined) => void
}

/**
 * Which question the index is answering.
 *
 * A native `<select>` rather than the richer one beside it: five closed
 * options, no grouping and no search, which is exactly the case `NativeSelect`
 * exists for — and on a phone it opens the operating system's picker rather
 * than a div pretending to be one.
 */
export function ViewSelect({ value, onChange }: ViewSelectProps) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="content-view" className="text-xs font-medium text-muted-foreground">
        View
      </label>
      <NativeSelect
        id="content-view"
        className="w-52"
        value={value ?? ALL}
        onChange={(event) =>
          onChange(event.target.value === ALL ? undefined : (event.target.value as WorkQueueView))
        }
      >
        <option value={ALL}>All content</option>
        {VIEWS.map((view) => (
          <option key={view} value={view}>
            {VIEW_LABEL[view]}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}
