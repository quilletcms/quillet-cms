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
import { ArrayField } from './array-field'
import { AssetField } from './asset-field'
import { CodeField } from './code-field'
import { DateField } from './date-field'
import { LinkField } from './link-field'
import { MarkdownField } from './markdown-field'
import { PluralField } from './plural-field'
import { RefField } from './ref-field'
import { RichTextField } from './richtext-field'
import { TemplateField } from './template-field'
import type { FieldWiring } from '@/components/form/field'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type StringSpec = Extract<LeafSpec, { kind: 'string' }>

/**
 * Radix reserves the empty string for its own placeholder, and an enum may hold
 * any string at all — so every real choice is prefixed and the "nothing chosen"
 * item cannot collide with one.
 */
const CHOSEN = (value: string) => `v:${value}`
const NOTHING = 'nothing'

/**
 * The `type` a `format` is worth turning into, for the formats that are still
 * a box of text.
 *
 * `date` and `date-time` are not here any more: §3.5 gives them controls of
 * their own, and `date-field.tsx` is where the round trip that costs — a
 * control with its own idea of what a moment is — is pinned down.
 */
function inputType(format: string | undefined): string {
  if (format === 'email') return 'email'
  if (format === 'uri' || format === 'iri') return 'url'
  return 'text'
}

interface LeafFieldProps {
  /** Which environment's documents a reference may point at, and in whose
   * locale they are named. */
  slug: string
  env: string
  defaultLocale: string
  /** The locale being edited: a plural draws that locale's forms. */
  locale: string
  documentKey: string
  spec: LeafSpec
  value: unknown
  /** The property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
  /**
   * What to say about a part of the value, by its path below this field — a
   * plural's forms, each of which the API refuses at `<field>.<form>`.
   */
  errorBelow?: (path: string) => string | undefined
}

/**
 * One property of a simple schema, as the control that can hold exactly it.
 *
 * Every branch answers `undefined` for an empty control, which is the rule that
 * keeps the form from inventing content: an emptied box means the document does
 * not have that property, never that it has it and it is `""` or `0`. The
 * checkbox is the one exception, because an unticked box is a real `false` and
 * there is no third state to draw.
 */
export function LeafField({
  slug,
  env,
  defaultLocale,
  locale,
  documentKey,
  spec,
  value,
  onChange,
  error,
  errorBelow,
}: LeafFieldProps) {
  if (spec.kind === 'ref') {
    return (
      <RefField
        slug={slug}
        env={env}
        defaultLocale={defaultLocale}
        documentKey={documentKey}
        spec={spec}
        value={value}
        onChange={onChange}
        error={error}
      />
    )
  }
  if (spec.kind === 'asset') {
    return <AssetField slug={slug} spec={spec} value={value} onChange={onChange} error={error} />
  }
  if (spec.kind === 'array') {
    return <ArrayField spec={spec} value={value} onChange={onChange} error={error} />
  }
  if (spec.kind === 'template') {
    return <TemplateField spec={spec} value={value} onChange={onChange} error={error} />
  }
  if (spec.kind === 'plural') {
    return (
      <PluralField
        spec={spec}
        locale={locale}
        value={value}
        onChange={onChange}
        error={error}
        errorAt={errorBelow}
      />
    )
  }
  if (spec.kind === 'link') {
    return (
      <LinkField
        slug={slug}
        env={env}
        defaultLocale={defaultLocale}
        documentKey={documentKey}
        spec={spec}
        value={value}
        onChange={onChange}
        error={error}
      />
    )
  }

  return (
    <FieldLayout label={spec.label} help={spec.help} error={error} required={spec.required}>
      {(wiring) =>
        spec.kind === 'boolean' ? (
          // Wrapped, because a vertical `Field` stretches every direct child to
          // its full width — which is right for a box you type in and wrong for
          // a checkbox: unwrapped it draws as a full-width filled bar with a
          // tick in the middle, which reads as a progress bar rather than
          // something to tick. The wrapper takes the width and the box keeps
          // its own size.
          <div className="flex">
            <Checkbox
              {...wiring}
              aria-required={spec.required || undefined}
              checked={value === true}
              onCheckedChange={(checked) => onChange(checked === true)}
            />
          </div>
        ) : spec.kind === 'number' ? (
          <Input
            {...wiring}
            aria-required={spec.required || undefined}
            type="number"
            inputMode={spec.integer ? 'numeric' : 'decimal'}
            step={spec.integer ? 1 : 'any'}
            min={spec.minimum}
            max={spec.maximum}
            value={typeof value === 'number' ? String(value) : ''}
            onChange={(event) => {
              const text = event.target.value
              const next = Number(text)
              // An empty box is no value, and never `0`: `Number('')` is zero,
              // which would make clearing a field a way of writing one.
              onChange(text === '' || Number.isNaN(next) ? undefined : next)
            }}
            className="max-w-40"
          />
        ) : spec.kind === 'richtext' ? (
          <RichTextField
            value={value}
            onChange={onChange}
            label={spec.label}
            required={spec.required}
            wiring={wiring}
          />
        ) : spec.kind === 'code' ? (
          <CodeField
            value={value}
            onChange={onChange}
            label={spec.label}
            language={spec.language}
            required={spec.required}
            wiring={wiring}
          />
        ) : (
          <StringControl spec={spec} value={value} onChange={onChange} wiring={wiring} />
        )
      }
    </FieldLayout>
  )
}

interface StringControlProps {
  spec: StringSpec
  value: unknown
  onChange: (next: unknown) => void
  wiring: FieldWiring
}

/**
 * A string, in whichever of four boxes the schema asked for: a closed list, a
 * paragraph, a Markdown pane, or a line of text.
 */
function StringControl({ spec, value, onChange, wiring }: StringControlProps) {
  const text = typeof value === 'string' ? value : ''
  // Emptied means gone, so a field somebody cleared is a field the body no
  // longer has — and the schema says "missing" rather than "too short".
  const write = (next: string) => onChange(next === '' ? undefined : next)

  // On the control as well as beside the label. `aria-required` is what a
  // screen reader is told; the badge `FieldLayout` draws is what everybody
  // else reads, and it is the badge the builder already puts on the same field
  // — a form generated from a schema marking its required fields nowhere left
  // two screens describing one rule differently.
  const required = spec.required || undefined

  if (spec.enum !== undefined) {
    // What the document already holds, even where the schema no longer offers
    // it: a select that silently showed nothing would look like an empty field
    // and save as one.
    const options = spec.enum.includes(text) || text === '' ? spec.enum : [...spec.enum, text]
    return (
      <Select
        value={text === '' ? NOTHING : CHOSEN(text)}
        onValueChange={(chosen) => write(chosen === NOTHING ? '' : chosen.slice(2))}
      >
        <SelectTrigger
          id={wiring.id}
          aria-describedby={wiring['aria-describedby']}
          aria-invalid={wiring['aria-invalid']}
          aria-required={required}
          className="max-w-60"
        >
          <SelectValue placeholder="Choose one" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOTHING}>None</SelectItem>
          {options.map((choice) => (
            <SelectItem key={choice} value={CHOSEN(choice)}>
              {choice}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  if (spec.format === 'date' || spec.format === 'date-time') {
    return (
      <DateField
        format={spec.format}
        value={value}
        onChange={onChange}
        required={spec.required}
        wiring={wiring}
      />
    )
  }

  if (spec.widget === 'markdown') {
    return (
      <MarkdownField
        value={value}
        onChange={onChange}
        label={spec.label}
        required={spec.required}
        wiring={wiring}
      />
    )
  }

  if (spec.widget === 'textarea') {
    return (
      <Textarea
        {...wiring}
        aria-required={required}
        rows={3}
        value={text}
        onChange={(event) => write(event.target.value)}
      />
    )
  }

  return (
    <Input
      {...wiring}
      aria-required={required}
      type={inputType(spec.format)}
      value={text}
      onChange={(event) => write(event.target.value)}
    />
  )
}
