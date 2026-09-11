import { useId, useMemo } from 'react'
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { isObject } from '@/lib/json-schema-problems'
import { placeProblems } from '@/lib/schema-form/field-problems'
import { LeafField } from './leaf-field'
import type { FieldSpec, ObjectSpec } from '@/lib/schema-form/simple-schema'
import type { Problem } from '@/lib/json-schema-problems'

/** A body, as the form reads and writes it. */
type Content = Record<string, unknown>

/**
 * A property set, taken off, or left alone.
 *
 * A copy every time rather than a mutation: the object handed in is the parse
 * of the draft the JSON view is showing, and editing it in place would change
 * what that view is holding without anybody re-rendering.
 */
function withProperty(content: Content, name: string, value: unknown): Content {
  const next = { ...content }
  if (value === undefined) delete next[name]
  else next[name] = value
  return next
}

/** An object with something in it, or nothing at all. */
function orNothing(content: Content): Content | undefined {
  return Object.keys(content).length === 0 ? undefined : content
}

interface SchemaFormProps {
  /**
   * Which environment the body belongs to, for the one field that needs more
   * than the schema to be drawn: a reference is chosen from real documents.
   */
  slug: string
  env: string
  /** The locale a reference's candidates are named in. */
  defaultLocale: string
  /** The document this body belongs to, which no reference in it may name. */
  documentKey: string
  fields: FieldSpec[]
  /** The body as JSON — the draft's parse, never a copy the form keeps. */
  value: unknown
  /** The body as it should now be; the draft is the one that re-serialises it. */
  onChange: (next: Content) => void
  /** Everything wrong with the body, from the browser and from the server. */
  problems: Problem[]
}

/**
 * A document's body as a form, generated from its schema (design §6).
 *
 * The form holds nothing. Every control is drawn from the JSON handed in and
 * every edit is handed straight back out, so the JSON view, the dirty flag,
 * Save, the conflict banner and the 422 all go on working exactly as they did —
 * there is one draft and one serialiser, and this is a second way of looking at
 * them rather than a second copy of them. That is also why a property the
 * schema never mentioned survives an edit: the body is spread, not rebuilt.
 */
export function SchemaForm({
  slug,
  env,
  defaultLocale,
  documentKey,
  fields,
  value,
  onChange,
  problems,
}: SchemaFormProps) {
  const content = isObject(value) ? value : {}
  const placed = useMemo(() => placeProblems(fields, problems), [fields, problems])

  return (
    <FieldGroup>
      {fields.map((field) =>
        field.kind === 'object' ? (
          <ObjectFieldSet
            key={field.name}
            slug={slug}
            env={env}
            defaultLocale={defaultLocale}
            documentKey={documentKey}
            spec={field}
            value={content[field.name]}
            error={placed.byField.get(field.name)}
            errorFor={(name) => placed.byField.get(`${field.name}.${name}`)}
            onChange={(next) => onChange(withProperty(content, field.name, next))}
          />
        ) : (
          <LeafField
            key={field.name}
            slug={slug}
            env={env}
            defaultLocale={defaultLocale}
            documentKey={documentKey}
            spec={field}
            value={content[field.name]}
            error={placed.byField.get(field.name)}
            onChange={(next) => onChange(withProperty(content, field.name, next))}
          />
        ),
      )}
    </FieldGroup>
  )
}

interface ObjectFieldSetProps {
  slug: string
  env: string
  defaultLocale: string
  documentKey: string
  spec: ObjectSpec
  value: unknown
  onChange: (next: Content | undefined) => void
  /** What is wrong with the group itself, rather than with a field in it. */
  error?: string
  errorFor: (name: string) => string | undefined
}

/**
 * One level of nesting, as a `<fieldset>` with a `<legend>`.
 *
 * A fieldset because that is what a group of fields with one name is: the
 * legend is read before each control inside it, so "Title" under "Hero"
 * announces as the hero's title without the label having to repeat the group's
 * name.
 */
function ObjectFieldSet({
  slug,
  env,
  defaultLocale,
  documentKey,
  spec,
  value,
  onChange,
  error,
  errorFor,
}: ObjectFieldSetProps) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const held = isObject(value) ? value : {}
  const describedBy = [spec.help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ')

  return (
    <FieldSet
      aria-describedby={describedBy || undefined}
      className="rounded-lg border p-4"
      data-invalid={error ? 'true' : undefined}
    >
      <FieldLegend variant="label">{spec.label}</FieldLegend>
      {spec.help ? <FieldDescription id={helpId}>{spec.help}</FieldDescription> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {spec.fields.map((sub) => (
        <LeafField
          key={sub.name}
          slug={slug}
          env={env}
          defaultLocale={defaultLocale}
          documentKey={documentKey}
          spec={sub}
          value={held[sub.name]}
          error={errorFor(sub.name)}
          // An object with nothing left in it is a property the document does
          // not have: clearing the last field inside a group should not leave
          // `"hero": {}` behind for the schema to complain about.
          onChange={(next) => onChange(orNothing(withProperty(held, sub.name, next)))}
        />
      ))}
    </FieldSet>
  )
}
