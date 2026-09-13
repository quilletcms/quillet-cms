import { useId, useState } from 'react'
import { FieldLayout } from '@/components/form/field'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { isObject } from '@/lib/json-schema-problems'
import { schemeProblem } from '@/lib/link-address'
import { RefPicker } from './ref-picker'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

/** The two keys a link value may carry, exactly one of them (§8.4). */
const HREF = 'href'
const REF = 'ref'
const LABEL = 'label'

/** What the choice is between, in the words the person reads. */
const KINDS = [
  { value: HREF, label: 'A web address' },
  { value: REF, label: 'A document in this project' },
] as const

type Kind = (typeof KINDS)[number]['value']

/** A link may point at any document; delivery leaves it exactly as stored. */
const ANY_DOCUMENT = '*'

interface LinkFieldProps {
  slug: string
  env: string
  defaultLocale: string
  /** The document being edited: the one document it may not point at. */
  documentKey: string
  spec: Extract<LeafSpec, { kind: 'link' }>
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * An outbound address or a pointer at a document — exactly one (§3.5, §8.4).
 *
 * A choice and then one control, rather than two boxes and a rule: the value
 * may hold `href` **or** `ref` and never both, so offering both boxes would be
 * offering a body the API refuses. Choosing the other kind *removes* the one
 * that was there, which is why the swap is a single write rather than two.
 *
 * A link's `ref` is a plain key and stays one: delivery leaves links exactly as
 * stored, because a link wants the target's key for the site to route with, not
 * its body inlined. So the control is the same combobox a reference uses — over
 * any document in the environment — and what it writes is a string at `ref`,
 * not a `{ $ref }` object.
 */
export function LinkField({
  slug,
  env,
  defaultLocale,
  documentKey,
  spec,
  value,
  onChange,
  error,
}: LinkFieldProps) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const held = isObject(value) ? value : {}
  const label = typeof held[LABEL] === 'string' ? held[LABEL] : ''
  const href = typeof held[HREF] === 'string' ? held[HREF] : undefined
  const ref = typeof held[REF] === 'string' ? held[REF] : undefined

  // What the value already says, and only otherwise what somebody chose: a
  // body that holds a `ref` is a document link whatever this control last did,
  // so the two cannot disagree after an edit made in the JSON view.
  const [chosen, setChosen] = useState<Kind>(HREF)
  const kind: Kind = ref !== undefined ? REF : href !== undefined ? HREF : chosen

  const describedBy = [spec.help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ')

  /** The link as it should now be, or nothing at all once it is empty. */
  function write(next: Record<string, unknown>) {
    const kept = Object.fromEntries(
      Object.entries(next).filter(([, held_]) => held_ !== undefined && held_ !== ''),
    )
    onChange(Object.keys(kept).length === 0 ? undefined : kept)
  }

  function choose(next: Kind) {
    setChosen(next)
    // The other key goes with the choice: a value carrying both is one the API
    // refuses outright, so it is never written even for a moment.
    write({ ...held, [HREF]: undefined, [REF]: undefined })
  }

  return (
    <FieldSet
      aria-describedby={describedBy || undefined}
      className="rounded-lg border p-4"
      data-invalid={error ? 'true' : undefined}
    >
      <FieldLegend variant="label">{spec.label}</FieldLegend>
      {spec.help ? <FieldDescription id={helpId}>{spec.help}</FieldDescription> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}

      <FieldLayout label="Label">
        {(wiring) => (
          <Input
            {...wiring}
            value={label}
            autoComplete="off"
            onChange={(event) => write({ ...held, [LABEL]: event.target.value })}
            className="max-w-80"
          />
        )}
      </FieldLayout>

      <div role="radiogroup" aria-label="Link to" className="flex flex-wrap gap-4">
        {KINDS.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={`${id}-kind`}
              value={option.value}
              checked={kind === option.value}
              onChange={() => choose(option.value)}
              className="size-4 accent-primary"
            />
            {option.label}
          </label>
        ))}
      </div>

      {kind === HREF ? (
        <AddressField
          value={href ?? ''}
          required={spec.required}
          onChange={(next) => write({ ...held, [HREF]: next })}
        />
      ) : (
        <FieldLayout label="Document">
          {(wiring) => (
            <RefPicker
              slug={slug}
              env={env}
              defaultLocale={defaultLocale}
              documentKey={documentKey}
              target={ANY_DOCUMENT}
              label="Document"
              value={ref ?? ''}
              required={spec.required}
              wiring={wiring}
              onPick={(key) => write({ ...held, [REF]: key })}
              onClear={() => write({ ...held, [REF]: undefined })}
            />
          )}
        </FieldLayout>
      )}
    </FieldSet>
  )
}

interface AddressFieldProps {
  value: string
  required: boolean
  onChange: (next: string) => void
}

/**
 * The address itself, with the API's own refusal said before the save is.
 *
 * Under the box rather than beside the field's own error, because it is about
 * what is in *this* box — and it goes quiet while the address is still being
 * typed, since `htt` is on its way to `https://` and a box that turns red on
 * the third keystroke is red the whole time somebody is filling it in.
 */
function AddressField({ value, required, onChange }: AddressFieldProps) {
  const problem = schemeProblem(value)

  return (
    <FieldLayout label="Address" error={problem ?? undefined}>
      {(wiring) => (
        <Input
          {...wiring}
          aria-required={required || undefined}
          type="url"
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FieldLayout>
  )
}
