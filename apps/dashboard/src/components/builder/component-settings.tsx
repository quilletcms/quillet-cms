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
import { SINGLETONS_SEGMENT } from '@/lib/key'
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  type BuilderComponent,
} from '@/lib/schema-builder'
import { componentNameProblem, holdsText, type BuilderProblems } from './model'

/** Radix reserves the empty string for its placeholder; "None" is a real choice. */
const NONE = 'none'
const CHOSEN = (name: string) => `f:${name}`

interface ComponentSettingsProps {
  component: BuilderComponent
  onChange: (next: BuilderComponent) => void
  /** The component's name; `null` while it is being typed on the New screen. */
  name: string | null
  /** What is in the Name box, which only the New screen can change. */
  typedName: string
  onNameChange: (next: string) => void
  /** Every name this environment already holds, for the refusal above. */
  taken: readonly string[]
  problems: BuilderProblems
}

/**
 * A component's own settings (§3.2).
 *
 * `Name` is disabled once the component exists. A rename is a different
 * operation with a different guard — every instance, every embedding component
 * and the generated types name it — and an editable box here would be a rename
 * that looked like a typo correction.
 *
 * `Preview field` offers the current *text* fields and nothing else, because
 * that is what §8.1 accepts (`checkPreview` refuses anything whose `type` is
 * not `string`): a select over the fields that exist is how somebody picks one
 * without learning that the rule is `type: string`.
 */
export function ComponentSettings({
  component,
  onChange,
  name,
  typedName,
  onNameChange,
  taken,
  problems,
}: ComponentSettingsProps) {
  const set = (patch: Partial<BuilderComponent>) => onChange({ ...component, ...patch })
  const textFields = component.fields.filter((field) => holdsText(field) && field.name !== '')

  return (
    <div className="flex flex-col gap-4">
      <FieldLayout
        label="Name"
        help={
          name === null
            ? 'Lowercase letters, digits and dashes; this becomes the type name.'
            : 'A component keeps the name it was created with.'
        }
        error={problems.name ?? componentNameProblem(typedName, taken) ?? undefined}
      >
        {(wiring) => (
          <Input
            {...wiring}
            value={name ?? typedName}
            disabled={name !== null}
            autoFocus={name === null}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onNameChange(event.target.value)}
            className="max-w-80 font-mono"
          />
        )}
      </FieldLayout>

      <FieldLayout
        label="Title"
        help="What this component is called on every screen, and the document's title."
        error={
          problems.at('title') ??
          problems.title ??
          (component.title.length > MAX_TITLE_LENGTH
            ? `Use at most ${MAX_TITLE_LENGTH} characters.`
            : undefined)
        }
      >
        {(wiring) => (
          <Input
            {...wiring}
            value={component.title}
            onChange={(event) => set({ title: event.target.value })}
            className="max-w-80"
          />
        )}
      </FieldLayout>

      <FieldLayout
        label="Description"
        help="What it is for, for whoever picks it next."
        error={
          problems.at('description') ??
          (component.description.length > MAX_DESCRIPTION_LENGTH
            ? `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`
            : undefined)
        }
      >
        {(wiring) => (
          <Textarea
            {...wiring}
            rows={2}
            value={component.description}
            onChange={(event) => set({ description: event.target.value })}
          />
        )}
      </FieldLayout>

      <FieldLayout
        label="Preview field"
        help="Which field labels an instance in listings and pickers."
        error={problems.at('x-quillet.preview')}
      >
        {(wiring) => (
          <Select
            value={component.preview === '' ? NONE : CHOSEN(component.preview)}
            onValueChange={(chosen) => set({ preview: chosen === NONE ? '' : chosen.slice(2) })}
          >
            <SelectTrigger
              id={wiring.id}
              aria-describedby={wiring['aria-describedby']}
              aria-invalid={wiring['aria-invalid']}
              className="w-full max-w-80"
            >
              {/* A placeholder, so a value matching no item still reads as
                  something. `setComponent` keeps `preview` naming a field that
                  exists, so this is the belt under the braces rather than the
                  thing on screen. */}
              <SelectValue placeholder="None" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>None</SelectItem>
              {textFields.map((field) => (
                <SelectItem key={field.id} value={CHOSEN(field.name)}>
                  {field.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FieldLayout>

      {/* The consequence goes under the label rather than beside the box,
          because it is the thing somebody needs *before* ticking it. */}
      <FieldLayout
        label="Singleton"
        help={`One instance, at \`${SINGLETONS_SEGMENT}/${name ?? (typedName || '<name>')}\`. The library opens it instead of creating instances.`}
        error={problems.at('x-quillet.singleton')}
      >
        {(wiring) => (
          <div className="flex">
            <Checkbox
              {...wiring}
              checked={component.singleton}
              onCheckedChange={(checked) => set({ singleton: checked === true })}
            />
          </div>
        )}
      </FieldLayout>
    </div>
  )
}
