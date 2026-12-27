import { useEffect, useRef, useState } from 'react'
import { XIcon } from 'lucide-react'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_OPTIONS, MAX_OPTION_LENGTH } from '@/lib/schema-builder'

interface OptionListProps {
  options: string[]
  onChange: (next: string[]) => void
  error?: string
  /** What the list is called; the Select field's own options by default. */
  label?: string
  help?: string
  /** What the button that adds one says, so two chip lists are two actions. */
  addLabel?: string
  /** The most this list may hold. */
  max?: number
  /**
   * The longest one entry may be, or `null` for a list whose `refuse` says
   * so itself — a box that stopped at the bound would cut a pasted name short
   * without a word.
   */
  maxLength?: number | null
  /**
   * Why `value` may not join the list, or `null` where it may.
   *
   * Asked on Add, before the entry is in: a refused entry stays in the box,
   * with the sentence under it, so it can be fixed rather than retyped. The
   * sentence goes once the box or the list changes. A list with no rule of its own —
   * a Select's options, whose two refusals are about the list as it stands —
   * takes whatever is typed.
   */
  refuse?: (value: string, options: readonly string[]) => string | null
}

/**
 * A Select field's options, as a keyboard-reorderable chip list (§3.5).
 *
 * `array-field.tsx`'s chips with two refusals of its own, and the same
 * reordering gesture: Alt with an arrow on the chip that has focus, announced
 * politely, with the moved chip's own button refocused after the re-render —
 * because focus left on the chip that *used* to be there would move a
 * different option on the next keypress.
 */
export function OptionList({
  options,
  onChange,
  error,
  label = 'Options',
  help = `Up to ${MAX_OPTIONS}, each at most ${MAX_OPTION_LENGTH} characters, all different.`,
  addLabel = 'Add option',
  max = MAX_OPTIONS,
  maxLength = MAX_OPTION_LENGTH,
  refuse,
}: OptionListProps) {
  const [draft, setDraft] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const refocus = useRef<number | null>(null)
  const handles = useRef<(HTMLButtonElement | null)[]>([])
  const addControl = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (refocus.current === null) return
    handles.current[refocus.current]?.focus()
    refocus.current = null
  })

  const full = options.length >= max

  function add(): void {
    const value = draft.trim()
    if (value === '' || full) return
    const refused = refuse?.(value, options) ?? null
    if (refused !== null) {
      setRefusal(refused)
      return
    }
    onChange([...options, value])
    setDraft('')
    setRefusal(null)
    setAnnouncement(`${value} added.`)
  }

  function remove(at: number): void {
    const gone = options[at]
    const next = options.filter((_, index) => index !== at)
    onChange(next)
    // The list the refusal was about is not the list any more: the name it
    // turned away may well fit now, and Add will say so if it still does not.
    setRefusal(null)
    setAnnouncement(`${gone} removed.`)
    if (next.length === 0) addControl.current?.focus()
    else refocus.current = Math.min(at, next.length - 1)
  }

  function move(at: number, to: number): void {
    if (to < 0 || to >= options.length) return
    const next = [...options]
    const [moved] = next.splice(at, 1)
    next.splice(to, 0, moved)
    onChange(next)
    setAnnouncement(`${moved} moved to position ${to + 1} of ${next.length}.`)
    refocus.current = to
  }

  return (
    <FieldLayout label={label} help={help} error={refusal ?? error}>
      {(wiring) => (
        // `relative` for the same reason `field-list.tsx` carries it: the
        // `sr-only` live region below is absolutely positioned, and without a
        // positioned ancestor it stretches the document rather than this box.
        <div className="relative flex flex-col gap-2">
          {options.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {options.map((option, at) => (
                <li
                  // The index and not the value: the list may briefly hold the
                  // same option twice, which is exactly the state the refusal
                  // above is about, and two chips keyed alike would take the
                  // wrong one out.
                  key={at}
                  className="inline-flex items-center gap-1 rounded-4xl border bg-muted/50 py-0.5 pr-1 pl-1 text-xs"
                >
                  <button
                    type="button"
                    ref={(element) => {
                      handles.current[at] = element
                    }}
                    aria-label={`Move ${option}`}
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
                    className="rounded-4xl px-1.5 font-mono focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {option}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${option}`}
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
            <Input
              {...wiring}
              ref={addControl}
              maxLength={maxLength ?? undefined}
              autoComplete="off"
              spellCheck={false}
              value={draft}
              disabled={full}
              onChange={(event) => {
                setDraft(event.target.value)
                setRefusal(null)
              }}
              // Enter adds, because a box beside an Add button is a box people
              // press Enter in. Prevented, so it cannot also submit a form.
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                add()
              }}
              className="max-w-60"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={add}
              disabled={draft.trim() === '' || full}
            >
              {addLabel}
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
