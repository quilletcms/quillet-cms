import { useId } from 'react'
import type { DocumentMetadata } from './metadata-form'

/** Which side of a conflict a field's value is taken from. */
export type MetadataSide = 'yours' | 'latest'

/** The fields a person can be asked about — everything but the note. */
export type MetadataFields = Omit<DocumentMetadata, 'message'>

export type MetadataField = keyof MetadataFields

/** One answer per field, defaulting to yours: nothing is taken away silently. */
export type MetadataSides = Record<MetadataField, MetadataSide>

/** The order they are asked in, which is the order the form shows them in. */
const FIELDS: { field: MetadataField; label: string }[] = [
  { field: 'title', label: 'Title' },
  { field: 'order', label: 'Order' },
  { field: 'tags', label: 'Tags' },
  { field: 'searchable', label: 'Searchable' },
  { field: 'schema', label: 'Schema' },
]

/**
 * A value as a sentence can carry it.
 *
 * Two kinds of nothing get the same dash on purpose: "no title" and "inherit
 * from the folder" are both *this field says nothing*, and the difference is
 * not something a comparison row is the place to teach.
 */
function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.join(', ')
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  return String(value)
}

/** Whether the two sides actually disagree, compared as they are sent. */
function differs(field: MetadataField, yours: MetadataFields, latest: MetadataFields): boolean {
  return JSON.stringify(yours[field] ?? null) !== JSON.stringify(latest[field] ?? null)
}

interface MetadataChoiceProps {
  yours: MetadataFields
  latest: MetadataFields
  choice: MetadataSides
  onChange: (field: MetadataField, side: MetadataSide) => void
}

/**
 * The metadata half of a conflict, field by field.
 *
 * Here at all because the concurrency token is a hash of the *body*: a title
 * somebody else changed while this editor held the screen is neither detected
 * nor refused, so a resolved save would put the old one back without anybody
 * being asked. Rather than claim a protection the token does not provide, the
 * panel shows both sides of every field the two disagree about and takes an
 * answer — and shows nothing at all where they agree, which is the usual case.
 */
export function MetadataChoice({ yours, latest, choice, onChange }: MetadataChoiceProps) {
  const group = useId()
  const rows = FIELDS.filter(({ field }) => differs(field, yours, latest))
  if (rows.length === 0) return null

  return (
    <div className="flex flex-col gap-3">
      {rows.map(({ field, label }) => (
        <fieldset key={field} className="rounded-md border p-3">
          <legend className="px-1 text-xs font-medium">{label}</legend>
          <div className="flex flex-col gap-1.5 sm:flex-row sm:gap-4">
            {(['yours', 'latest'] as const).map((side) => (
              // The value sits beside the label rather than inside it: a radio
              // called "Latest Their title" is a radio whose name changes with
              // the document, and "pick Latest" is the choice being made.
              <div key={side} className="flex min-w-0 items-baseline gap-2 text-sm">
                <input
                  type="radio"
                  id={`${group}-${field}-${side}`}
                  name={`${group}-${field}`}
                  value={side}
                  checked={choice[field] === side}
                  onChange={() => onChange(field, side)}
                />
                <label htmlFor={`${group}-${field}-${side}`}>
                  {side === 'yours' ? 'Yours' : 'Latest'}
                </label>
                <span className="truncate text-muted-foreground">
                  {show((side === 'yours' ? yours : latest)[field])}
                </span>
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  )
}
