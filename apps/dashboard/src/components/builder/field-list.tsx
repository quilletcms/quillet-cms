import { useEffect, useId, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  MAX_GROUP_FIELDS,
  MAX_ROOT_FIELDS,
  newField,
  type BuilderField,
} from '@/lib/schema-builder'
import { FieldRow } from './field-row'
import { AT_GROUP_BOUND, AT_ROOT_BOUND, type BuilderProblems } from './model'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

/** How the handle works, said once for the whole list (§3.3). */
const HINT = 'Alt+Up and Alt+Down move this field; drag it with a pointer.'

/**
 * Which list a drag began in, carried as the `dataTransfer` *type*.
 *
 * As the type rather than as the payload, because a browser in the drag's
 * protected mode refuses `getData` during `dragover` and still answers `types`:
 * the one moment the answer is needed is the one moment the data is sealed. A
 * sub-field dragged to the root would change what object it belongs to, which
 * is a different operation from reordering (§3.3).
 */
const DRAG_TYPE = (listId: string) => `application/x-quillet-field-${listId}`

let sequence = 0

interface FieldListProps {
  fields: BuilderField[]
  onChange: (next: BuilderField[]) => void
  /** What the list is called, so a group's list is not the component's. */
  label: string
  /** A group's sub-fields, which may only be leaves and are bounded at 50. */
  nested?: boolean
  library: readonly SchemaSummary[]
  self: string
  /** The path these fields' server messages are keyed under (§3.9). */
  base: string
  problems: BuilderProblems
  /** How many instances hold this component, or `null` while nobody knows. */
  instances: number | null
}

/**
 * The component's fields, in the order they will be drawn (§3.3).
 *
 * An `<ol>` because the order is content (§2.2) rather than presentation: it is
 * written into `x-quillet.order`, it is what the form view sorts by, and a
 * screen reader announcing "3 of 7" is announcing a fact.
 *
 * **Keyboard first.** Alt+ArrowUp and Alt+ArrowDown move the focused row one
 * place, exactly as `schema-form/array-field.tsx` moves a chip — the same keys,
 * the same polite announcement, the same refocus of the moved row's handle
 * after the re-render, because focus left on the row that *used* to be there
 * would move a different field on the next keypress.
 *
 * **Pointer dragging is an addition**, built on the browser's own events: a
 * list of a few dozen rows moved within one list needs nothing a library adds,
 * and every library brings a keyboard model of its own to reconcile with the
 * one the dashboard already has.
 */
export function FieldList({
  fields,
  onChange,
  label,
  nested = false,
  library,
  self,
  base,
  problems,
  instances,
}: FieldListProps) {
  const hintId = useId()
  const [listId] = useState(() => {
    sequence += 1
    return String(sequence)
  })
  const [announcement, setAnnouncement] = useState('')
  const [dropAt, setDropAt] = useState<{ index: number; position: 'before' | 'after' } | null>(null)
  // The row that was just added, so it opens with its name box focused — and
  // only that row, which is why it is an id rather than a flag.
  const [added, setAdded] = useState<string | null>(null)
  // Which row's handle should take focus once the list has re-rendered in its
  // new order. A ref and not state, because nothing renders differently for it.
  const refocus = useRef<number | null>(null)
  const handles = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (refocus.current === null) return
    handles.current[refocus.current]?.focus()
    refocus.current = null
  })

  const bound = nested ? MAX_GROUP_FIELDS : MAX_ROOT_FIELDS
  const full = fields.length >= bound

  function move(at: number, to: number): void {
    if (to < 0 || to >= fields.length) return
    const next = [...fields]
    const [moved] = next.splice(at, 1)
    next.splice(to, 0, moved)
    onChange(next)
    setAnnouncement(
      `${moved.name || 'The new field'} moved to position ${to + 1} of ${next.length}.`,
    )
    refocus.current = to
  }

  function add(): void {
    if (full) return
    const field = newField()
    setAdded(field.id)
    onChange([...fields, field])
  }

  /**
   * Stopped at the row it started on, every time.
   *
   * A group's rows are inside a row of this list, so without this the outer
   * row's handler runs too as the event bubbles — and a drag that began on a
   * sub-field would carry *both* lists' marks, which is exactly the answer the
   * boundary check below is written to refuse (§3.3).
   */
  function onDragStart(event: React.DragEvent, index: number): void {
    event.stopPropagation()
    event.dataTransfer.setData(DRAG_TYPE(listId), String(index))
    event.dataTransfer.effectAllowed = 'move'
  }

  /** Where a drag would land, or nothing at all for one from another list. */
  function onDragOver(event: React.DragEvent, index: number): void {
    event.stopPropagation()
    if (!event.dataTransfer.types.includes(DRAG_TYPE(listId))) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const box = event.currentTarget.getBoundingClientRect()
    // `clientY` is a number in a browser and nothing at all in a synthesised
    // event, and `undefined <= 0` is false — which would read every drop as
    // "after" and land each one a place further than the line said.
    const y = typeof event.clientY === 'number' ? event.clientY : 0
    // The midpoint counts as "before", which is also what a laid-out-at-zero
    // row answers: jsdom gives every box no height at all, and a rule that
    // read the exact middle as "after" would make every drop there land one
    // place further than the line said.
    const position = y <= box.top + box.height / 2 ? 'before' : 'after'
    setDropAt({ index, position })
  }

  function onDrop(event: React.DragEvent, index: number): void {
    event.stopPropagation()
    const raw = event.dataTransfer.getData(DRAG_TYPE(listId))
    setDropAt(null)
    if (raw === '') return
    event.preventDefault()
    const from = Number(raw)
    if (Number.isNaN(from) || from === index) return
    const position = dropAt?.index === index ? dropAt.position : 'before'
    // One place further for a drop *after* a row that is below the one being
    // moved, because taking the row out first shifts everything under it up.
    const to = position === 'before' ? index : index + 1
    move(from, from < to ? to - 1 : to)
  }

  return (
    // `relative`, and it matters: the two `sr-only` paragraphs below are
    // `position: absolute`, so without a positioned ancestor their containing
    // block is the page itself — and a live region sitting two thousand pixels
    // down a scrolled list makes the *document* that tall, which scrolls the
    // whole shell instead of the content area.
    <div className="relative flex flex-col gap-2">
      <ol aria-label={label} className="flex flex-col gap-2">
        {fields.map((field, index) => (
          <FieldRow
            key={field.id}
            field={field}
            index={index}
            dropPosition={dropAt?.index === index ? dropAt.position : undefined}
            siblings={fields}
            library={library}
            self={self}
            nested={nested}
            base={`${base}properties.${field.name}`}
            problems={problems}
            instances={instances}
            fresh={field.id === added}
            handleRef={(element) => {
              handles.current[index] = element
            }}
            hintId={hintId}
            onChange={(next) =>
              onChange(fields.map((other) => (other.id === field.id ? next : other)))
            }
            onRemove={() => onChange(fields.filter((other) => other.id !== field.id))}
            onMove={move}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDragEnd={() => setDropAt(null)}
          >
            {field.type === 'group' ? (
              <FieldList
                fields={field.fields}
                onChange={(sub) =>
                  onChange(
                    fields.map((other) =>
                      other.id === field.id ? { ...other, fields: sub } : other,
                    ),
                  )
                }
                label={`Fields of ${field.name || 'the new field'}`}
                nested
                library={library}
                self={self}
                base={`${base}properties.${field.name}.`}
                problems={problems}
                instances={instances}
              />
            ) : null}
          </FieldRow>
        ))}
      </ol>

      {/* One hint for the whole list, pointed at by every handle: forty copies
          of the same sentence in the accessibility tree is forty things to
          walk past. */}
      <p id={hintId} className="sr-only">
        {HINT}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {/* `aria-disabled` rather than `disabled`, the trade this dashboard
            makes everywhere: a control that cannot be reached can never say
            why it is there (§9.4). */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={full || undefined}
          aria-description={full ? (nested ? AT_GROUP_BOUND : AT_ROOT_BOUND) : undefined}
          className="aria-disabled:opacity-70"
          onClick={add}
        >
          <Plus aria-hidden="true" />
          Add field
        </Button>
        {full ? (
          <p className="text-xs text-muted-foreground">{nested ? AT_GROUP_BOUND : AT_ROOT_BOUND}</p>
        ) : null}
      </div>

      {/* Always rendered, never conditionally: a live region that appears at
          the same moment as its text announces nothing. */}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
