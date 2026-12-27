import { FieldLayout } from '@/components/form/field'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { type BuilderField } from '@/lib/schema-builder'

/** Radix reserves the empty string for its placeholder; nothing else is `v:`-led. */
const CHOSEN = (value: string) => `v:${value}`
const NOTHING = 'nothing'

interface DefaultControlProps {
  field: BuilderField
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A field's default, drawn with the field's own control (§3.6).
 *
 * The same control and not a text box, because a default typed as text is a
 * default that can be the wrong *type*: `"3"` for a Number, `"yes"` for a
 * Boolean. Drawing the real control makes the whole class impossible, and what
 * is left — a value inside the type and outside the constraints — is what
 * `defaultProblem` is for, and what the API refuses again.
 */
export function DefaultControl({ field, onChange, error }: DefaultControlProps) {
  return (
    <FieldLayout label="Default" error={error}>
      {(wiring) => {
        if (field.type === 'boolean') {
          return (
            <div className="flex">
              <Checkbox
                {...wiring}
                checked={field.default === true}
                onCheckedChange={(checked) => onChange(checked === true ? true : undefined)}
              />
            </div>
          )
        }
        if (field.type === 'select') {
          const value = typeof field.default === 'string' ? field.default : ''
          return (
            <Select
              value={value === '' ? NOTHING : CHOSEN(value)}
              onValueChange={(chosen) => onChange(chosen === NOTHING ? undefined : chosen.slice(2))}
            >
              <SelectTrigger
                id={wiring.id}
                aria-describedby={wiring['aria-describedby']}
                aria-invalid={wiring['aria-invalid']}
                className="w-full max-w-80"
              >
                <SelectValue placeholder="None" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NOTHING}>None</SelectItem>
                {field.options.map((option) => (
                  <SelectItem key={option} value={CHOSEN(option)}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
        if (field.type === 'number' || field.type === 'integer') {
          return (
            <Input
              {...wiring}
              type="number"
              step={field.type === 'integer' ? 1 : 'any'}
              value={typeof field.default === 'number' ? String(field.default) : ''}
              onChange={(event) =>
                onChange(event.target.value === '' ? undefined : Number(event.target.value))
              }
              className="max-w-40"
            />
          )
        }
        if (field.type === 'list') {
          // A list's default is the whole list, and the only honest control for
          // "every value it starts with" is the values themselves, comma
          // separated — the chips next door edit *this* field's options, not a
          // default array, and two chip lists in one row read as one.
          const items = Array.isArray(field.default) ? field.default : []
          return (
            <Input
              {...wiring}
              autoComplete="off"
              value={items.map(String).join(', ')}
              onChange={(event) => onChange(parseList(event.target.value, field.itemKind))}
              className="max-w-80"
            />
          )
        }
        if (
          field.type === 'longtext' ||
          field.type === 'markdown' ||
          field.type === 'code' ||
          field.type === 'template'
        ) {
          return (
            <Textarea
              {...wiring}
              rows={3}
              spellCheck={field.type !== 'code'}
              value={typeof field.default === 'string' ? field.default : ''}
              onChange={(event) =>
                onChange(event.target.value === '' ? undefined : event.target.value)
              }
            />
          )
        }
        return (
          <Input
            {...wiring}
            type={INPUT_TYPES[field.type] ?? 'text'}
            autoComplete="off"
            value={typeof field.default === 'string' ? field.default : ''}
            onChange={(event) =>
              onChange(event.target.value === '' ? undefined : event.target.value)
            }
            className="max-w-80"
          />
        )
      }}
    </FieldLayout>
  )
}

/** The `type` a string field's own control carries, where the platform has one. */
const INPUT_TYPES: Partial<Record<BuilderField['type'], string>> = {
  date: 'date',
  datetime: 'datetime-local',
  url: 'url',
  email: 'email',
}

/** A comma-separated line as the list it stands for, or nothing at all. */
function parseList(text: string, kind: BuilderField['itemKind']): unknown {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (parts.length === 0) return undefined
  if (kind === 'boolean') return parts.map((part) => part === 'true')
  if (kind === 'number' || kind === 'integer') {
    return parts.map((part) => (Number.isNaN(Number(part)) ? part : Number(part)))
  }
  return parts
}
