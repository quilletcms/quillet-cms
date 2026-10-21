import { useId, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import {
  Controller,
  type Control,
  type ControllerRenderProps,
  type FieldValues,
  type Path,
} from 'react-hook-form'
import { Badge } from '@/components/ui/badge'
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'

/**
 * What the render prop hands to whatever control it wraps.
 *
 * `ControllerRenderProps` is react-hook-form's half — `value`, `onChange`,
 * `onBlur`, `name`, `ref`. The rest is the accessibility wiring, kept as plain
 * props so an `Input`, a `Textarea`, a `Select` trigger or a CodeMirror wrapper
 * all get it by spreading and none of them has to know how it was computed.
 */
export interface FieldWiring {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
  'data-invalid'?: 'true'
}

export type FieldControlProps<T extends FieldValues> = ControllerRenderProps<T, Path<T>> &
  FieldWiring

/**
 * Where the help sits: `'above'` the control is today's order, `'below'` is the
 * one the redesigned screens use — label, control, error, help — so a failure
 * shows right under the box it is about (spec §6.2, §6.3).
 *
 * Opt-in rather than a new default: thirty-odd forms are laid out the old way,
 * and they move together when the rollout does, not one by one as a side
 * effect of whichever screen happened to be redesigned first.
 */
export type HelpPlacement = 'above' | 'below'

/**
 * Deliberately *not* `ComponentProps<'div'>` and friends: nothing here is
 * spread onto the DOM. A field's markup — which element carries the id, where
 * the description goes, what the error is wired to — is this component's
 * business, and a caller reaching past it with a `className` or an
 * `aria-describedby` of its own is how an error ends up somewhere other than
 * under its control. The props are the four things a field is made of.
 */
interface FieldProps<T extends FieldValues, TOut> {
  /**
   * `form.control`, and the reason this component is type-safe at all.
   *
   * `T` appears nowhere else that TypeScript can infer from — `name: Path<T>` is
   * a string literal being checked against `T`, not a source of it, and the
   * `children` callback is contravariant. Without this prop every `<Field>`
   * resolves `T` to `FieldValues`, `Path<T>` widens to `string`, and a
   * misspelled `name` compiles into a field that registers and never submits.
   *
   * `TOut` rides along only so a form whose schema transforms — where the
   * parsed payload is a different shape from the fields — still fits. This
   * component never touches it. The `unknown` between them is react-hook-form's
   * context slot, which this codebase never uses.
   */
  control: Control<T, unknown, TOut>
  name: Path<T>
  label: string
  /**
   * A `string` and not a `ReactNode`: it lands inside a `<p>`, where a node
   * could legally nest block content.
   */
  help?: string
  helpPlacement?: HelpPlacement
  children: (field: FieldControlProps<T>) => ReactNode
}

/**
 * The one way a form field is laid out: label, help, control, error — in that
 * order, or label, control, error, help where `helpPlacement` says so — with
 * the error wired as the control's accessible description (spec §9.2, §9.3).
 *
 * shadcn's `ui/field` primitives are styling only: `Field` is a `<div
 * role="group">`, `FieldLabel` carries no `htmlFor`, and the description and
 * error carry no `id`. So the ids are generated here and threaded by hand —
 * that plumbing is the whole point of this component, and the reason no screen
 * is allowed to lay a field out itself.
 */
export function Field<T extends FieldValues, TOut = T>({
  control,
  name,
  label,
  help,
  helpPlacement,
  children,
}: FieldProps<T, TOut>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FieldLayout
          label={label}
          help={help}
          helpPlacement={helpPlacement}
          error={fieldState.error?.message}
        >
          {(wiring) => children({ ...field, ...wiring })}
        </FieldLayout>
      )}
    />
  )
}

interface FieldLayoutProps {
  label: string
  help?: string
  helpPlacement?: HelpPlacement
  /** What is wrong with the value, from wherever this form's verdicts come. */
  error?: string
  /**
   * Whether a body without this field is refused, drawn beside the label.
   *
   * Only where a caller says so, and the generated form is the caller that
   * does: the builder badges a required field on its own row, so a form
   * generated from that same schema marking it nowhere left the two screens
   * describing one rule differently — and somebody filling in a page found out
   * which fields were required by being refused. The same badge, so the word
   * and its colour are the ones they have already read.
   */
  required?: boolean
  children: (wiring: FieldWiring) => ReactNode
}

/**
 * The layout and the wiring on their own, for a control react-hook-form knows
 * nothing about.
 *
 * The generated form over a document's body is the reason it exists: that form
 * is a view of the JSON draft rather than a form with state of its own (a
 * second copy of the body is exactly the bug the JSON view would then
 * disagree with), so there is no `Control` to hand `Field` and no `FieldError`
 * to read a message out of. What it still needs is every other form's
 * accessibility contract, to the letter — so that contract lives here, in one
 * place, and `Field` above is a react-hook-form adapter for it.
 */
export function FieldLayout({
  label,
  help,
  helpPlacement = 'above',
  error,
  required,
  children,
}: FieldLayoutProps) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  // On the message, not on an error object: `FieldError` renders nothing for an
  // error with no message, and pointing `aria-describedby` at an element that
  // was never rendered is worse than saying nothing.
  const invalid = Boolean(error)
  const below = helpPlacement === 'below'
  // Both ids when there is an error: the help still applies, and a screen
  // reader should read the constraint and the failure, not just one. In the
  // order they are drawn, so what is heard matches what is seen.
  const helpRef = help ? helpId : null
  const errorRef = invalid ? errorId : null
  const describedBy = (below ? [errorRef, helpRef] : [helpRef, errorRef]).filter(Boolean).join(' ')
  const description = help ? <FieldDescription id={helpId}>{help}</FieldDescription> : null

  return (
    <FieldRoot data-invalid={invalid ? 'true' : undefined}>
      {/* The marker is beside the label and not inside it. The accessible
          name of this control is the field's label and nothing else — a box
          announced as "title Required" is named something the schema does not
          call it — and a `<label>` carrying the word would say it to every
          reader of the label's text as well. `aria-required` on the control is
          what a screen reader is told; this is the badge the builder already
          puts on the same field, for everybody else. */}
      {required ? (
        <div className="flex items-center gap-2">
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Badge aria-hidden="true" variant="secondary" className="font-normal">
            Required
          </Badge>
        </div>
      ) : (
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
      )}
      {below ? null : description}
      {children({
        id,
        'aria-describedby': describedBy || undefined,
        'aria-invalid': invalid || undefined,
        'data-invalid': invalid ? 'true' : undefined,
      })}
      {invalid ? (
        below ? (
          // The icon is for whoever scans a long form for what went wrong; the
          // sentence is the message, so it is the only thing read out.
          <FieldError id={errorId} className="flex items-start gap-1.5">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>{error}</span>
          </FieldError>
        ) : (
          <FieldError id={errorId}>{error}</FieldError>
        )
      ) : null}
      {below ? description : null}
    </FieldRoot>
  )
}
