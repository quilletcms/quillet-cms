import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, GripVertical, Plus, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { isObject } from '@/lib/json-schema-problems'
import { blockIndexIn, blockKey } from '@/lib/preview/render'
import { COMPONENT_KEY } from '@/lib/schema-form/field-spec'
import type { BlockSpec, BlocksSpec } from '@/lib/schema-form/simple-schema'

/** What to say instead of adding another block (§3.5's `maxItems`). */
function fullMessage(maxItems: number): string {
  return maxItems === 1
    ? 'This list holds at most 1 block.'
    : `This list holds at most ${maxItems} blocks.`
}

/** A block whose component is not on the list any more. */
function unknownBlock(component: string): string {
  return `This block is a \`${component}\`, which this list no longer allows.`
}

/** What the removal confirmation says, so it names the block it is about. */
function removalMessage(label: string, position: number): string {
  return `Remove the ${label} block at position ${position}?`
}

/** A block's name on screen: which component it is, and where it sits. */
function blockName(label: string, position: number, total: number): string {
  return `${label}, block ${position} of ${total}`
}

/** What a stored block says it is, where it says anything at all. */
function componentOf(item: unknown): string {
  if (!isObject(item)) return ''
  const named = item[COMPONENT_KEY]
  return typeof named === 'string' ? named : ''
}

/** The kind this item is, or `undefined` for one the list no longer allows. */
function blockFor(blocks: BlockSpec[], item: unknown): BlockSpec | undefined {
  const component = componentOf(item)
  return blocks.find((block) => block.component === component)
}

/** What one block's fields are drawn with, by whoever drew the list. */
export interface BlockRender {
  block: BlockSpec
  /** The item as an object, which is what its fields read their values from. */
  item: Record<string, unknown>
  index: number
  /** The item as it should now be; `_component` is put back by the list. */
  onChange: (next: Record<string, unknown>) => void
}

interface BlockListFieldProps {
  spec: BlocksSpec
  value: unknown
  /** The list's new value, or `undefined` to take the property off the body. */
  onChange: (next: unknown) => void
  error?: string
  /**
   * The block the preview pane was last clicked at, or `null`: the matching
   * row scrolls into view and outlines itself if that block belongs to this
   * list. Keyed by `blockKey(name, index)` — the list's own field name paired
   * with the position — rather than a bare index, because a component may
   * declare more than one block list and a bare index cannot tell them apart.
   * `render.tsx` draws this same key onto the corresponding `.qp-block` as
   * `data-block`, which is what makes the two sides of the click-through agree
   * on what "block 2 of the sections list" means without either one knowing
   * about the other's DOM.
   */
  activeBlock?: string | null
  /** Told which block, by key (`blockKey`), the pointer is over — or `null` on the way out. */
  onHoverBlock?: (key: string | null) => void
  /**
   * One block's fields.
   *
   * A render prop rather than a recursion of its own: a group, an embedded
   * component and a block's body are the same job — draw these specs against
   * this object — and a second copy of that walk here is how a field kind ends
   * up drawn everywhere except inside a block.
   */
  renderBlock: (render: BlockRender) => ReactNode
}

/**
 * A list whose items are each one of several components (§4.2).
 *
 * The Add menu is what sets `_component`, which is the whole mechanism: an item
 * that says `"_component": "hero"` matches `hero` and no other, so two
 * components of the same shape are told apart by the name rather than by the
 * validator failing "must match exactly one". The form always writes it, on
 * every edit and not only on the first.
 *
 * A stored block whose component the list no longer allows is *shown*, with a
 * sentence saying so, rather than dropped: this form's contract is that a body
 * survives an edit it was not about (the body is spread, never rebuilt), and a
 * block silently removed is content gone without a save anybody asked for. Its
 * controls stay, so taking it out is still a decision somebody makes.
 *
 * Reordering is Alt with an arrow on the block's handle, announced and
 * refocused — the same model `array-field.tsx` moves a chip with. A block is a
 * whole object, so pointer dragging is *not* added here: the rows are tall, one
 * may be several screens long, and a drag across a page of nested fieldsets is
 * a gesture nobody completes. The keyboard model is the complete one.
 */
export function BlockListField({
  spec,
  value,
  onChange,
  error,
  activeBlock = null,
  onHoverBlock = () => {},
  renderBlock,
}: BlockListFieldProps) {
  const blocks = Array.isArray(value) ? value : []
  const limit = spec.maxItems
  const full = limit !== undefined && blocks.length >= limit
  const [announcement, setAnnouncement] = useState('')
  /** Which block a confirmation is open about, by index; `null` while none is. */
  const [removing, setRemoving] = useState<number | null>(null)
  // Which handle takes focus once the list has re-rendered in its new order:
  // focus left on the row that *used* to be there would move a different block
  // on the next keypress. A ref, because nothing renders differently for it.
  const refocus = useRef<number | null>(null)
  const handles = useRef<(HTMLButtonElement | null)[]>([])
  const addButton = useRef<HTMLButtonElement | null>(null)
  // One row per block, so a click in the preview has something to scroll to;
  // the ref rather than an id, because a `<fieldset>` scrolled by `id` would
  // still need this same array to look the id up by index.
  const rows = useRef<(HTMLFieldSetElement | null)[]>([])
  // This list's own share of `activeBlock` — `null` whenever the click landed
  // on some other block list (I4: a component may declare more than one).
  const activeIndex = blockIndexIn(spec.name, activeBlock)

  useEffect(() => {
    if (refocus.current === null) return
    handles.current[refocus.current]?.focus()
    refocus.current = null
  })

  // The click-through's incoming half: a block clicked in the preview scrolls
  // its row on the form into view. Keyed on `activeIndex` alone, not on every
  // render, so re-clicking a block that is already in view still scrolls —
  // but a keystroke elsewhere in the document does not yank focus back down
  // to it.
  useEffect(() => {
    if (activeIndex === null) return
    rows.current[activeIndex]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [activeIndex])

  /** The list as it is now, or nothing at all once the last block is gone. */
  function commit(next: unknown[]): void {
    onChange(next.length === 0 ? undefined : next)
  }

  function add(block: BlockSpec): void {
    commit([...blocks, { [COMPONENT_KEY]: block.component }])
    setAnnouncement(`${block.label} added as block ${blocks.length + 1}.`)
  }

  function remove(index: number, label: string): void {
    const next = blocks.filter((_, held) => held !== index)
    commit(next)
    setAnnouncement(`${label} removed from position ${index + 1}.`)
    // Onto the handle that took its place, or back to the button that adds one
    // when nothing did: focus that lands on `<body>` is focus lost.
    if (next.length === 0) addButton.current?.focus()
    else refocus.current = Math.min(index, next.length - 1)
  }

  function move(index: number, to: number, label: string): void {
    if (to < 0 || to >= blocks.length) return
    const next = [...blocks]
    const [moved] = next.splice(index, 1)
    next.splice(to, 0, moved)
    commit(next)
    setAnnouncement(`${label} moved to position ${to + 1} of ${next.length}.`)
    refocus.current = to
  }

  const removingBlock = removing === null ? undefined : blocks[removing]
  const removingLabel =
    removing === null
      ? ''
      : (blockFor(spec.blocks, removingBlock)?.label ?? componentOf(removingBlock))

  return (
    <FieldSet className="rounded-lg border p-4" data-invalid={error ? 'true' : undefined}>
      {/* Inside the legend, because a `<legend>` has to be the fieldset's first
          child for the group to be named by it at all — and `aria-hidden`, so
          the name stays the field's own: a group announced as "sections
          Required" is named something the schema does not call it. */}
      <FieldLegend variant="label">
        {spec.label}
        {spec.required ? (
          <Badge aria-hidden="true" variant="secondary" className="ml-2 font-normal">
            Required
          </Badge>
        ) : null}
      </FieldLegend>
      {spec.help ? <FieldDescription>{spec.help}</FieldDescription> : null}
      {error ? <FieldError>{error}</FieldError> : null}

      {blocks.map((item, index) => {
        const block = blockFor(spec.blocks, item)
        const label = block?.label ?? componentOf(item)
        const name = blockName(label, index + 1, blocks.length)
        return (
          <fieldset
            key={index}
            ref={(element) => {
              rows.current[index] = element
            }}
            // Named here rather than by the legend, because the legend carries
            // the block's two buttons on the same line — and a group announced
            // as "Hero, block 1 of 2 Move block 1 Remove block 1" names
            // nothing. The words a screen reader gets are the words on screen.
            aria-label={name}
            className={
              activeIndex === index
                ? 'rounded-lg border border-dashed p-3 ring-2 ring-ring ring-offset-2'
                : 'rounded-lg border border-dashed p-3'
            }
            onMouseEnter={() => onHoverBlock(blockKey(spec.name, index))}
            onMouseLeave={() => onHoverBlock(null)}
            onKeyDown={(event) => {
              if (!event.altKey) return
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                move(index, index - 1, label)
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                move(index, index + 1, label)
              }
            }}
          >
            <legend className="flex w-full items-center justify-between gap-2 px-1">
              <span className="font-heading text-sm font-medium">{name}</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  ref={(element) => {
                    handles.current[index] = element
                  }}
                  aria-label={`Move block ${index + 1}`}
                  // How it moves, said on the control that moves it: the
                  // gesture is Alt with an arrow, and nothing else on screen
                  // says so.
                  aria-description="Alt with an arrow key moves this block."
                  className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <GripVertical aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove block ${index + 1}`}
                  onClick={() => setRemoving(index)}
                  className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </span>
            </legend>

            {block === undefined ? (
              <p className="text-sm text-muted-foreground">{unknownBlock(componentOf(item))}</p>
            ) : (
              renderBlock({
                block,
                item: isObject(item) ? item : {},
                index,
                // `_component` put back on every write, not only on the first:
                // it is what makes the item decidable, and an edit that dropped
                // it would make the block match nothing.
                onChange: (next) =>
                  commit(
                    blocks.map((held, held_index) =>
                      held_index === index ? { ...next, [COMPONENT_KEY]: block.component } : held,
                    ),
                  ),
              })
            )}
          </fieldset>
        )
      })}

      {full ? (
        // Reachable rather than `disabled`, with the reason beside it: a
        // control that goes quiet at the bound leaves nothing to explain why
        // another block cannot be added.
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" aria-disabled="true" ref={addButton}>
            <Plus aria-hidden="true" />
            Add block
            <ChevronDown aria-hidden="true" />
          </Button>
          <p className="text-sm text-muted-foreground">{fullMessage(limit)}</p>
        </div>
      ) : (
        <div>
          {/* Not modal: a modal menu puts `aria-hidden` over everything behind
              it, focusable controls and all (axe `aria-hidden-focus`). */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" ref={addButton}>
                <Plus aria-hidden="true" />
                Add block
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {/* One item per allowed component, however many there are: a
                  button that sometimes adds a block and sometimes opens a menu
                  is two controls wearing one label. */}
              {spec.blocks.map((block) => (
                <DropdownMenuItem key={block.component} onSelect={() => add(block)}>
                  {block.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Always rendered, never conditionally: a live region that appears at
          the same moment as its text announces nothing. */}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title="Remove this block?"
        // The sentence *is* the target: a block has no name of its own, so what
        // names it is which component it is and where in the list it sits.
        target={removing === null ? '' : removalMessage(removingLabel, removing + 1)}
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (removing === null) return
          remove(removing, removingLabel)
          setRemoving(null)
        }}
      />
    </FieldSet>
  )
}
