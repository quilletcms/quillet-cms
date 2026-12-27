import { useId, useMemo } from 'react'
import { FieldLayout } from '@/components/form/field'
import { Badge } from '@/components/ui/badge'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { isObject } from '@/lib/json-schema-problems'
import { placeholderProblem, placeholderToken } from '@/lib/placeholders'
import {
  exampleFor,
  pluralCategories,
  pluralFormsDiffer,
  type PluralCategory,
} from '@/lib/plural-categories'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type PluralSpec = Extract<LeafSpec, { kind: 'plural' }>

interface PluralFieldProps {
  spec: PluralSpec
  /** The locale being edited, whose grammar says which forms there are. */
  locale: string
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  /** What is wrong with the plural as a whole. */
  error?: string
  /** What is wrong with one form, by its name. */
  errorAt?: (form: string) => string | undefined
}

/** `one · 1`: the form, and a number that falls in it, where one does. */
function formLabel(locale: string, form: PluralCategory): string {
  const example = exampleFor(locale, form)
  return example === null ? form : `${form} · ${example}`
}

/**
 * One text per plural form of the locale being edited, form by form.
 *
 * The forms are the locale's (`pluralCategories`), so the same field draws two
 * boxes in English and four in Ukrainian, each labelled with a number that
 * takes that form — `few · 2`, `many · 5` — because "few" alone tells a
 * translator nothing about where Ukrainian draws the line.
 *
 * A key the locale does not take — English's forms copied into a Ukrainian
 * row, say — is drawn too, under its own name, rather than silently kept: the
 * API refuses the plural for it, and the sentence that says so sits on the
 * field with the box to empty right there. A form whose placeholders differ is
 * told so under its own box as it is typed, and an emptied form leaves the
 * object, so a plural with nothing in it is no property at all.
 */
export function PluralField({
  spec,
  locale,
  value,
  onChange,
  error,
  errorAt = () => undefined,
}: PluralFieldProps) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const forms = useMemo(() => pluralCategories(locale), [locale])
  const held = isObject(value) ? value : {}
  const taken = new Set<string>(forms)
  const strays = Object.keys(held).filter((key) => !taken.has(key))

  const problem = error ?? (strays.length > 0 ? pluralFormsDiffer(locale, forms) : undefined)
  const hint =
    spec.placeholders.length > 0
      ? `Write each form with ${spec.placeholders.map(placeholderToken).join(', ')}.`
      : undefined
  const help = [spec.help, hint].filter(Boolean).join(' ')
  const describedBy = [help ? helpId : null, problem ? errorId : null].filter(Boolean).join(' ')

  function write(form: string, text: string): void {
    const next = { ...held }
    if (text === '') delete next[form]
    else next[form] = text
    onChange(Object.keys(next).length === 0 ? undefined : next)
  }

  const box = (form: string, label: string) => {
    const text = typeof held[form] === 'string' ? held[form] : ''
    const said = errorAt(form) ?? (text === '' ? null : placeholderProblem(text, spec.placeholders))
    return (
      <FieldLayout key={form} label={label} error={said ?? undefined}>
        {(wiring) => (
          <Input
            {...wiring}
            // The same words as the label beside it: the name a screen reader
            // gives the box, said exactly as a sighted translator reads it.
            aria-label={label}
            autoComplete="off"
            value={text}
            onChange={(event) => write(form, event.target.value)}
          />
        )}
      </FieldLayout>
    )
  }

  return (
    <FieldSet
      aria-describedby={describedBy || undefined}
      className="rounded-lg border p-4"
      data-invalid={problem ? 'true' : undefined}
    >
      {/* `aria-hidden` on the badge, so the group's name stays the field's own. */}
      <FieldLegend variant="label">
        {spec.label}
        {spec.required ? (
          <Badge aria-hidden="true" variant="secondary" className="ml-2 font-normal">
            Required
          </Badge>
        ) : null}
      </FieldLegend>
      {help ? <FieldDescription id={helpId}>{help}</FieldDescription> : null}
      {problem ? <FieldError id={errorId}>{problem}</FieldError> : null}
      {forms.map((form) => box(form, formLabel(locale, form)))}
      {strays.map((form) => box(form, form))}
    </FieldSet>
  )
}
