import { FieldLayout } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { isObject } from '@/lib/json-schema-problems'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

/** What a reference property holds: the key of the document it points at. */
const REF = '$ref'

/** Added under the box, because a key is not a title and nothing here says so. */
const HELP = 'Enter a document key.'

interface RefFieldProps {
  spec: Extract<LeafSpec, { kind: 'ref' }>
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A pointer at another document, typed by hand for now.
 *
 * The control is a placeholder and the shape it writes is not: `{ "$ref":
 * "landing/hero" }` is what the API resolves and what the type generator
 * describes, so the picker that replaces this box (spec §6) changes how a key
 * is chosen and nothing about what ends up in the body. That is the whole
 * reason this is a file of its own.
 *
 * Anything else the property carried is kept. A reference is an object, and a
 * document that had other keys in it should not lose them to a keystroke.
 */
export function RefField({ spec, value, onChange, error }: RefFieldProps) {
  const held = isObject(value) ? value : {}
  const key = typeof held[REF] === 'string' ? held[REF] : ''

  return (
    <FieldLayout
      label={spec.label}
      help={spec.help === undefined ? HELP : `${spec.help} ${HELP}`}
      error={error}
    >
      {(wiring) => (
        <Input
          {...wiring}
          aria-required={spec.required || undefined}
          value={key}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            const next = event.target.value
            // An emptied box is a reference the document does not have, not a
            // reference to nothing: `{ "$ref": "" }` would be a body claiming
            // to point somewhere.
            onChange(next === '' ? undefined : { ...held, [REF]: next })
          }}
        />
      )}
    </FieldLayout>
  )
}
