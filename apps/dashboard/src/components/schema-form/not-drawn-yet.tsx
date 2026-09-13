import { FieldDescription, FieldTitle } from '@/components/ui/field'

interface NotDrawnYetProps {
  label: string
  help?: string
}

/**
 * A field the form has no control for yet, named rather than left out.
 *
 * The form rule (§3.7) accepts every kind a component can declare, because it
 * is the *schema* it is a verdict about — whether the JSON is drawable at all —
 * and a schema with one rich text field must not take the Form tab away from
 * the six fields beside it. The controls arrive a slice at a time, so while one
 * is missing this says which field it is and where to edit it. A blank space
 * would read as a field the schema does not have.
 *
 * Not a control: there is nothing to focus and nothing to type, so it is a
 * label and a sentence rather than a disabled input somebody would tab into
 * and find inert.
 */
export function NotDrawnYet({ label, help }: NotDrawnYetProps) {
  return (
    <div className="grid gap-1.5">
      <FieldTitle>{label}</FieldTitle>
      {help ? <FieldDescription>{help}</FieldDescription> : null}
      <FieldDescription>Edit this field in the JSON view.</FieldDescription>
    </div>
  )
}
