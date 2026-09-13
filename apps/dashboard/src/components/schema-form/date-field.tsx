import { useId } from 'react'
import { Input } from '@/components/ui/input'
import type { FieldWiring } from '@/components/form/field'

/**
 * A moment in UTC, which is the one shape `<input type="datetime-local">` can
 * hold and put back unchanged: a date, a time to the minute or the second, and
 * a `Z`.
 */
const UTC_MOMENT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)Z$/

/** A plain calendar date, which is what `<input type="date">` holds exactly. */
const PLAIN_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A moment whose zone is an offset rather than `Z` — `…+02:00`. */
const OFFSET = /[+-]\d{2}:\d{2}$/

const OFFSET_MOMENT = 'This moment has an offset a date box cannot hold; edit it as text.'
const ODD_MOMENT = 'This moment is not one a date box can hold; edit it as text.'
const ODD_DATE = 'This date is not a plain YYYY-MM-DD date; edit it as text.'

interface DateFieldProps {
  /** Which of the two this property is; nothing else reaches this control. */
  format: 'date' | 'date-time'
  value: unknown
  /** The property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  required: boolean
  wiring: FieldWiring
}

/**
 * A date or a moment, in the browser's own control (§3.5).
 *
 * The v1 rule deliberately drew a *text* box for these, because a native date
 * control has an idea of its own about what a moment is and that is how a
 * timezone goes missing from a document nobody edited. §3.5 makes them types
 * with controls, so the reversal is explicit and the round trip is pinned:
 *
 * - `date` is `YYYY-MM-DD` both ways, which `<input type="date">` holds
 *   exactly. Nothing to convert and nothing to lose.
 * - `date-time` is RFC 3339, and `<input type="datetime-local">` holds a
 *   *local* moment with no zone at all. So the conversion is explicit and
 *   one-directional: the box's value is read as UTC and written with a `Z`,
 *   and a stored moment already in UTC shows unchanged — to the second, because
 *   showing `09:30` for a stored `09:30:45` and saving it back would throw
 *   away three quarters of a minute nobody edited.
 * - Anything else — a moment with an **offset**, a fractional second, a date
 *   that is not a date — cannot be shown in that box without either shifting it
 *   or dropping part of it. Both are edits nobody made, so it is drawn as text
 *   with a sentence saying why, and whatever is typed is stored verbatim.
 */
export function DateField({ format, value, onChange, required, wiring }: DateFieldProps) {
  const text = typeof value === 'string' ? value : ''
  const id = useId()
  const noteId = `${id}-note`
  // Emptied means gone, as everywhere else on this form.
  const write = (next: string) => onChange(next === '' ? undefined : next)

  const held = format === 'date' ? plainDate(text) : utcMoment(text)

  if (held === null) {
    const note = format === 'date' ? ODD_DATE : OFFSET.test(text) ? OFFSET_MOMENT : ODD_MOMENT
    return (
      <div className="grid gap-1.5">
        <Input
          {...wiring}
          aria-required={required || undefined}
          // Both, because the sentence is as much a part of reading this field
          // as its help is: `FieldLayout` owns the first and this owns the
          // second, so the two are joined rather than one replacing the other.
          aria-describedby={[wiring['aria-describedby'], noteId].filter(Boolean).join(' ')}
          type="text"
          value={text}
          onChange={(event) => write(event.target.value)}
          className="max-w-80"
        />
        <p id={noteId} className="text-sm text-muted-foreground">
          {note}
        </p>
      </div>
    )
  }

  return (
    <Input
      {...wiring}
      aria-required={required || undefined}
      type={format === 'date' ? 'date' : 'datetime-local'}
      value={held}
      onChange={(event) =>
        write(format === 'date' ? event.target.value : momentOf(event.target.value))
      }
      className="max-w-60"
    />
  )
}

/** The box's value for a stored date, or `null` for one it cannot hold. */
function plainDate(text: string): string | null {
  if (text === '') return ''
  return PLAIN_DATE.test(text) ? text : null
}

/** The box's value for a stored moment, or `null` for one it cannot hold. */
function utcMoment(text: string): string | null {
  if (text === '') return ''
  return UTC_MOMENT.exec(text)?.[1] ?? null
}

/**
 * What the box's local moment is stored as: the same wall clock, read as UTC.
 *
 * Read as UTC rather than converted from the reader's zone, because the two
 * directions have to be each other's inverse — a moment that came out of the
 * document must go back into it unchanged by having been looked at.
 */
function momentOf(local: string): string {
  if (local === '') return ''
  // `<input type="datetime-local">` answers to the minute unless it is holding
  // seconds, and RFC 3339 wants them either way.
  return `${local.length === 16 ? `${local}:00` : local}Z`
}
