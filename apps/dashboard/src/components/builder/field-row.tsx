import { useEffect, useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type BuilderField } from '@/lib/schema-builder'
import { FieldEditor } from './field-editor'
import { removalWarning, typeLabel, type BuilderProblems } from './model'
import type { components } from '@/api/schema'
import type { ReactNode } from 'react'

type SchemaSummary = components['schemas']['SchemaSummary']

export interface FieldRowProps {
  field: BuilderField
  index: number
  /** Where a drag that started on this row would land, or nothing. */
  dropPosition?: 'before' | 'after'
  /** The rows this one shares an object with, for the duplicate-name rule. */
  siblings: readonly BuilderField[]
  library: readonly SchemaSummary[]
  self: string
  nested: boolean
  base: string
  problems: BuilderProblems
  /** How many instances hold this component, or `null` while nobody knows. */
  instances: number | null
  onChange: (next: BuilderField) => void
  onRemove: () => void
  onMove: (from: number, to: number) => void
  /** The handle, so the list can put focus back on it after a reorder. */
  handleRef: (element: HTMLButtonElement | null) => void
  /** One hint for the whole list, pointed at by every handle. */
  hintId: string
  onDragStart: (event: React.DragEvent, index: number) => void
  onDragOver: (event: React.DragEvent, index: number) => void
  onDrop: (event: React.DragEvent, index: number) => void
  onDragEnd: () => void
  /** Whether this row was just added: open, with the name box focused (§3.3). */
  fresh?: boolean
  /** A group's own list, drawn by the caller so the recursion has one home. */
  children?: ReactNode
}

/** An open row, and the field as it was when it opened. */
interface Opening {
  snapshot: BuilderField
  /** Whether the name box takes the focus: a row somebody opened, or added. */
  focus?: boolean
}

/**
 * One field, collapsed to a line and expanded in place (§3.3).
 *
 * In place rather than in a dialog: a field is read against its neighbours —
 * is this the third one, is it the one after the image — and a modal over the
 * list hides exactly the context that makes the answer obvious.
 *
 * **Save and Cancel, and what they mean here.** The settings write into the
 * draft as they are typed — the row's own line, the preview select and a
 * group's sub-list all read the field live, and freezing the editor behind a
 * staging buffer would leave every one of them describing a field that no
 * longer exists. So the row remembers what the field looked like when it
 * opened: Save keeps what is there and shuts the row, Cancel puts the snapshot
 * back and shuts it. Neither touches the server — the component's own Save is
 * still the only thing that writes (§3.1).
 *
 * The row's accessible name is the field's own name followed by its type, so a
 * list of forty rows is forty distinguishable rows; the badges and the buttons
 * are not part of it, or every row would announce "Required Edit Remove" too.
 */
export function FieldRow({
  field,
  index,
  dropPosition,
  siblings,
  library,
  self,
  nested,
  base,
  problems,
  instances,
  onChange,
  onRemove,
  onMove,
  handleRef,
  hintId,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  fresh = false,
  children,
}: FieldRowProps) {
  /**
   * The opening itself, carrying what Cancel would put back.
   *
   * One piece of state rather than a flag beside a ref, because the snapshot
   * is only ever taken at the instant the row opens — and taking it in render,
   * where a ref would have to be written, is both a lint error and a lie: by
   * the next render the first keystroke has already changed the field.
   */
  const [opened, setOpened] = useState<Opening | null>(
    fresh ? { snapshot: field, focus: true } : null,
  )
  const [confirming, setConfirming] = useState(false)
  // Whether this field has ever been kept. A row that was added and not yet
  // saved has nothing to put back, so its Cancel undoes the Add itself.
  const [kept, setKept] = useState(!fresh)
  const named = field.name !== ''
  const label = field.label || field.name || 'New field'
  const refusals = problems.restOf(base)
  const stuck = problems.under(base)
  /**
   * Which refusal this row has already been shut on.
   *
   * A field the server refused opens itself: a message under a control nobody
   * can see is a message nobody can act on (§9.2). Having read it, somebody
   * may still shut the row — so the opening is derived, and shutting records
   * *which* refusal was dismissed rather than that one was. The next save
   * places a new `BuilderProblems`, so a field refused again opens again.
   */
  const [dismissed, setDismissed] = useState<BuilderProblems | null>(null)
  const expanded = opened !== null || (stuck && dismissed !== problems)
  // Where the focus goes when the row shuts: back to the button that opened
  // it, which is the one thing that unmounts under it.
  const editButton = useRef<HTMLButtonElement | null>(null)
  const returning = useRef(false)

  useEffect(() => {
    if (expanded || !returning.current) return
    returning.current = false
    editButton.current?.focus()
  }, [expanded])

  function shut(): void {
    returning.current = true
    setOpened(null)
    setDismissed(problems)
  }

  return (
    <li
      aria-label={`${field.name || 'New field'}, ${typeLabel(field.type)}`}
      // Only while it is collapsed: a row holding a dozen inputs is a row
      // somebody is selecting text inside, and a native drag would fight them
      // for every gesture.
      draggable={!expanded}
      data-drop-position={dropPosition}
      onDragStart={(event) => onDragStart(event, index)}
      onDragOver={(event) => onDragOver(event, index)}
      onDrop={(event) => onDrop(event, index)}
      onDragEnd={onDragEnd}
      onKeyDown={(event) => {
        if (!event.altKey) return
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          onMove(index, index - 1)
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          onMove(index, index + 1)
        }
      }}
      className="rounded-lg border bg-card p-2 data-[drop-position=after]:border-b-2 data-[drop-position=before]:border-t-2 data-[drop-position=after]:border-b-primary data-[drop-position=before]:border-t-primary"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          ref={handleRef}
          aria-label={`Move ${field.name || 'the new field'}`}
          aria-describedby={hintId}
          className="cursor-grab rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{typeLabel(field.type)}</span>
        {field.required ? <Badge variant="secondary">Required</Badge> : null}
        {field.type === 'component' || field.type === 'blocks' || field.translatable ? null : (
          <Badge variant="outline">Not translated</Badge>
        )}
        {/* Only while the row is shut: open, the way out is Save or Cancel,
            and a third door with semantics of its own is a door nobody can
            predict. */}
        {expanded ? null : (
          <Button
            type="button"
            ref={editButton}
            variant="ghost"
            size="sm"
            aria-expanded={false}
            onClick={() => setOpened({ snapshot: field, focus: true })}
          >
            {named ? `Edit ${field.name}` : 'Edit'}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            // Nothing to lose while the row is still empty: no name means no
            // instance can be holding a value for it (§3.3).
            if (named) setConfirming(true)
            else onRemove()
          }}
        >
          {named ? `Remove ${field.name}` : 'Remove'}
        </Button>
      </div>

      {/* Paragraphs rather than a list: a `<li>` here would be a list item
          inside a list item, and every reader counting the fields — a screen
          reader included — would count the refusals among them. */}
      {refusals.length > 0 ? (
        <div className="mt-1 pl-8 text-sm text-destructive">
          {refusals.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      ) : null}

      {expanded ? (
        <div className="flex flex-col gap-4 pt-2 pl-8">
          <FieldEditor
            field={field}
            siblings={siblings}
            library={library}
            self={self}
            nested={nested}
            base={base}
            problems={problems}
            autoFocusName={opened?.focus ?? false}
            onChange={onChange}
          >
            {children}
          </FieldEditor>

          {/* The visible words are Save and Cancel; the accessible name carries
              the field, because a dozen open rows are a dozen Saves otherwise
              — and the page's own Save is a different button entirely.
              Outline, because the page bar's Publish is the screen's one
              primary (spec §4), and this Save only closes the row. */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Save ${field.name || 'the new field'}`}
              onClick={() => {
                setKept(true)
                shut()
              }}
            >
              Save
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Cancel ${field.name || 'the new field'}`}
              onClick={() => {
                // Nothing to put back: the change this cancels is the Add
                // that made the row (§3.3 — an unnamed field holds nothing,
                // so there is nothing to confirm either).
                if (!kept) {
                  onRemove()
                  return
                }
                // A row a refusal opened has no snapshot: there was no
                // opening to take one at, and the field as it stands is
                // exactly what was saved.
                onChange(opened?.snapshot ?? field)
                shut()
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove the field \`${field.name}\`?`}
        target={field.name}
        description={removalWarning(instances)}
        confirmLabel="Remove"
        destructive
        onConfirm={onRemove}
      />
    </li>
  )
}
