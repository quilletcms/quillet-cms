import { useState } from 'react'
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

/**
 * One field, collapsed to a line and expanded in place (§3.3).
 *
 * In place rather than in a dialog: a field is read against its neighbours —
 * is this the third one, is it the one after the image — and a modal over the
 * list hides exactly the context that makes the answer obvious.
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
  const [open, setOpen] = useState(fresh)
  const [confirming, setConfirming] = useState(false)
  const named = field.name !== ''
  const label = field.label || field.name || 'New field'
  const refusals = problems.restOf(base)
  // A field the server refused opens itself: a message under a control nobody
  // can see is a message nobody can act on (§9.2).
  const expanded = open || problems.under(base)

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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setOpen((was) => !was)}
        >
          {named ? `Edit ${field.name}` : 'Edit'}
        </Button>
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
        <div className="pt-2 pl-8">
          <FieldEditor
            field={field}
            siblings={siblings}
            library={library}
            self={self}
            nested={nested}
            base={base}
            problems={problems}
            autoFocusName={fresh}
            onChange={onChange}
          >
            {children}
          </FieldEditor>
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
