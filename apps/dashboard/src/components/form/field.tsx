import { useId, type ReactNode } from 'react'
import {
  Controller,
  useFormContext,
  type ControllerRenderProps,
  type FieldValues,
  type Path,
} from 'react-hook-form'
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'

/**
 * What the render prop hands to whatever control it wraps.
 *
 * `ControllerRenderProps` is react-hook-form's half — `value`, `onChange`,
 * `onBlur`, `name`, `ref`. The rest is the accessibility wiring, kept as plain
 * props so an `Input`, a `Textarea`, a `Select` trigger or a CodeMirror wrapper
 * all get it by spreading and none of them has to know how it was computed.
 */
export type FieldControlProps<T extends FieldValues> = ControllerRenderProps<T, Path<T>> & {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
  'data-invalid'?: 'true'
}

interface FieldProps<T extends FieldValues> {
  name: Path<T>
  label: string
  help?: string
  children: (field: FieldControlProps<T>) => ReactNode
}

/**
 * The one way a form field is laid out: label, help, control, error — in that
 * order, with the error wired as the control's accessible description
 * (spec §9.2, §9.3).
 *
 * shadcn's `ui/field` primitives are styling only: `Field` is a `<div
 * role="group">`, `FieldLabel` carries no `htmlFor`, and the description and
 * error carry no `id`. So the ids are generated here and threaded by hand —
 * that plumbing is the whole point of this component, and the reason no screen
 * is allowed to lay a field out itself.
 */
export function Field<T extends FieldValues>({ name, label, help, children }: FieldProps<T>) {
  const form = useFormContext<T>()
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`

  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field, fieldState }) => {
        const invalid = Boolean(fieldState.error)
        // Both ids when there is an error: the help still applies, and a screen
        // reader should read the constraint and the failure, not just one.
        const describedBy = [help ? helpId : null, invalid ? errorId : null]
          .filter(Boolean)
          .join(' ')

        return (
          <FieldRoot data-invalid={invalid ? 'true' : undefined}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {help ? <FieldDescription id={helpId}>{help}</FieldDescription> : null}
            {children({
              ...field,
              id,
              'aria-describedby': describedBy || undefined,
              'aria-invalid': invalid || undefined,
              'data-invalid': invalid ? 'true' : undefined,
            })}
            {invalid ? <FieldError id={errorId} errors={[fieldState.error]} /> : null}
          </FieldRoot>
        )
      }}
    />
  )
}
