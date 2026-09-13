import { useEffect, useRef, useState } from 'react'
import { XIcon } from 'lucide-react'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { LeafSpec, PrimitiveSpec } from '@/lib/schema-form/simple-schema'

type ArraySpec = Extract<LeafSpec, { kind: 'array' }>

/**
 * Every choice a `Select` here offers, prefixed.
 *
 * Radix reserves the empty string for its placeholder, and an enum may contain
 * any string at all — including whatever sentinel a "nothing chosen" item would
 * want. Prefixing every real value makes a collision impossible instead of
 * unlikely.
 */
const CHOSEN = (value: string) => `v:${value}`
const NOTHING = 'nothing'

/** What a value looks like on its chip. A list holds primitives and no more. */
function chipText(value: unknown): string {
  return String(value)
}

/** The closed list an item may be chosen from, or `null` for a typed one. */
function choicesOf(items: PrimitiveSpec): string[] | null {
  if (items.kind === 'boolean') return ['true', 'false']
  return items.kind === 'string' ? (items.enum ?? null) : null
}

/** Typed text as the JSON the list holds, or `undefined` for nothing usable. */
function parseItem(text: string, items: PrimitiveSpec): unknown {
  if (text === '') return undefined
  if (items.kind === 'boolean') return text === 'true'
  if (items.kind === 'number') {
    const value = Number(text)
    return Number.isNaN(value) ? undefined : value
  }
  return text
}

interface ArrayFieldProps {
  spec: ArraySpec
  value: unknown
  /** The list's new value, or `undefined` to take the property off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A list of primitives, as chips (design §6).
 *
 * Chips rather than a row of inputs because the values are short and the
 * operations are the list's rather than each item's: add one, take one out, put
 * one before another. Reordering is Alt with an arrow on the chip that has
 * focus — the same gesture the document tree uses for moving things — and it is
 * announced, because a list that silently rearranges itself is a list nobody
 * using a screen reader can reorder at all.
 */
export function ArrayField({ spec, value, onChange, error }: ArrayFieldProps) {
  const items = Array.isArray(value) ? value : []
  const choices = choicesOf(spec.items)
  const [draft, setDraft] = useState('')
  const [announcement, setAnnouncement] = useState('')
  // Which chip's remove button should take focus once the list has re-rendered
  // in its new order: a reorder that left focus on the chip that *used* to be
  // there would move a different item on the next keypress.
  //
  // A ref and not state, because nothing renders differently for it — it is a
  // note to the effect below, which is the first moment the chip exists in its
  // new place.
  const refocus = useRef<number | null>(null)
  const removeButtons = useRef<(HTMLButtonElement | null)[]>([])
  const addControl = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (refocus.current === null) return
    removeButtons.current[refocus.current]?.focus()
    refocus.current = null
  })

  /** The list as it is now, or nothing at all once the last chip is gone. */
  function commit(next: unknown[]): void {
    onChange(next.length === 0 ? undefined : next)
  }

  function add(): void {
    const parsed = parseItem(draft, spec.items)
    if (parsed === undefined) return
    commit([...items, parsed])
    setDraft('')
    setAnnouncement(`${chipText(parsed)} added.`)
  }

  function remove(at: number): void {
    const gone = chipText(items[at])
    const next = items.filter((_, index) => index !== at)
    commit(next)
    setAnnouncement(`${gone} removed.`)
    // Onto the chip that took its place, or back to the box that adds one when
    // nothing took its place: focus that lands on `<body>` is focus lost.
    if (next.length === 0) addControl.current?.focus()
    else refocus.current = Math.min(at, next.length - 1)
  }

  function move(at: number, to: number): void {
    if (to < 0 || to >= items.length) return
    const next = [...items]
    const [moved] = next.splice(at, 1)
    next.splice(to, 0, moved)
    commit(next)
    setAnnouncement(`${chipText(moved)} moved to position ${to + 1} of ${next.length}.`)
    refocus.current = to
  }

  return (
    <FieldLayout label={spec.label} help={spec.help} error={error} required={spec.required}>
      {(wiring) => (
        <div className="flex flex-col gap-2">
          {items.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {items.map((item, at) => (
                <li
                  // The index and not the value: a list may hold the same value
                  // twice, and two chips keyed alike is a remove button that
                  // takes the wrong one out.
                  key={at}
                  className="inline-flex items-center gap-1 rounded-4xl border bg-muted/50 py-0.5 pr-1 pl-2.5 text-xs"
                  onKeyDown={(event) => {
                    if (!event.altKey) return
                    if (event.key === 'ArrowUp') {
                      event.preventDefault()
                      move(at, at - 1)
                    } else if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      move(at, at + 1)
                    }
                  }}
                >
                  <span className="font-mono">{chipText(item)}</span>
                  <button
                    type="button"
                    ref={(element) => {
                      removeButtons.current[at] = element
                    }}
                    aria-label={`Remove ${chipText(item)}`}
                    onClick={() => remove(at)}
                    className="rounded-4xl p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <XIcon aria-hidden="true" className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex items-center gap-2">
            {choices === null ? (
              <Input
                {...wiring}
                aria-required={spec.required || undefined}
                ref={addControl}
                type={spec.items.kind === 'number' ? 'number' : 'text'}
                step={spec.items.kind === 'number' && spec.items.integer ? 1 : undefined}
                autoComplete="off"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                // Enter adds, because a box beside an Add button is a box
                // people press Enter in. Prevented, so it cannot also reach a
                // form and submit the document.
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  add()
                }}
                className="max-w-60"
              />
            ) : (
              <Select
                value={draft === '' ? NOTHING : CHOSEN(draft)}
                onValueChange={(chosen) => setDraft(chosen === NOTHING ? '' : chosen.slice(2))}
              >
                <SelectTrigger
                  id={wiring.id}
                  aria-describedby={wiring['aria-describedby']}
                  aria-invalid={wiring['aria-invalid']}
                  aria-required={spec.required || undefined}
                  className="max-w-60"
                >
                  <SelectValue placeholder="Choose one" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOTHING}>Choose one</SelectItem>
                  {choices.map((choice) => (
                    <SelectItem key={choice} value={CHOSEN(choice)}>
                      {choice}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button type="button" variant="outline" size="sm" onClick={add} disabled={draft === ''}>
              Add
            </Button>
          </div>

          {/* Always rendered, never conditionally: a live region that appears
              at the same moment as its text announces nothing. */}
          <p aria-live="polite" className="sr-only">
            {announcement}
          </p>
        </div>
      )}
    </FieldLayout>
  )
}
