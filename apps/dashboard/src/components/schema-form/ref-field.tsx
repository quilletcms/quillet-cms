import { FieldLayout } from '@/components/form/field'
import { isObject } from '@/lib/json-schema-problems'
import { RefPicker } from './ref-picker'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

/** What a reference property holds: the key of the document it points at. */
const REF = '$ref'

interface RefFieldProps {
  slug: string
  env: string
  defaultLocale: string
  /** The document being edited: the one document it may not point at. */
  documentKey: string
  spec: Extract<LeafSpec, { kind: 'ref' }>
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A pointer at another document, chosen from the documents that fit.
 *
 * The shape written is the contract and the control is not: `{ "$ref":
 * "landing/hero" }` is what the API resolves and what the type generator
 * describes, so everything the picker does happens on the way to one string.
 * That is the whole reason this is a file of its own.
 *
 * Anything else the property carried is kept. A reference is an object, and a
 * document that had other keys in it should not lose them to a choice made in
 * a list — clearing the field is the one thing that takes the property away,
 * because a property that points nowhere is a property the document does not
 * have.
 */
export function RefField({
  slug,
  env,
  defaultLocale,
  documentKey,
  spec,
  value,
  onChange,
  error,
}: RefFieldProps) {
  const held = isObject(value) ? value : {}
  const key = typeof held[REF] === 'string' ? held[REF] : ''

  return (
    <FieldLayout label={spec.label} help={spec.help} error={error} required={spec.required}>
      {(wiring) => (
        <RefPicker
          slug={slug}
          env={env}
          defaultLocale={defaultLocale}
          documentKey={documentKey}
          target={spec.target}
          label={spec.label}
          value={key}
          required={spec.required}
          wiring={wiring}
          onPick={(next) => onChange({ ...held, [REF]: next })}
          onClear={() => onChange(undefined)}
        />
      )}
    </FieldLayout>
  )
}
