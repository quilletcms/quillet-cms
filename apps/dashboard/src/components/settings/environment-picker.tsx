import { useId, useState, type ComponentProps } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { environmentCopy, environmentKeyProblem, environmentNameFor } from './environment-fields'
import {
  TOKEN_CLASS,
  TOKEN_INPUT_CLASS,
  TOKEN_REMOVE_CLASS,
  TokenField,
} from '@/components/form/token-field'
import type { FieldWiring } from '@/components/form/field'

interface EnvironmentPickerProps {
  /** The chosen keys, in the order they were chosen — the order the API keeps. */
  value: string[]
  onChange: (next: string[]) => void
  onBlur?: () => void
  /** The field's label, so the chip list can say what it is a list of. */
  label: string
  wiring: FieldWiring
}

/**
 * Which environments a project is created with.
 *
 * A box you type a key into rather than a list you search, which is the one way
 * this differs from `LocalePicker` beside it — and it differs because the thing
 * being chosen differs. A locale comes from a catalogue of two hundred that the
 * API publishes; an environment is a name somebody invents for a copy of their
 * own content, and there is nothing to offer them.
 *
 * The key is checked here before it becomes a chip, against the same grammar
 * and the same reserved list the API enforces: a typo answered while the cursor
 * is still in the box is worth a duplicated rule, and the API is still the one
 * that decides — a key that slipped past this comes back under
 * `environments.N.key` and lands on this field.
 *
 * Keys and no display names. The API names an environment after its key unless
 * it is told otherwise, by one rule for all of them, so a form that asked for
 * "Staging" under `staging` would be asking somebody to type the default.
 */
export function EnvironmentPicker({
  value,
  onChange,
  onBlur,
  label,
  wiring,
}: EnvironmentPickerProps) {
  const baseId = useId()
  const problemId = `${baseId}-problem`
  const [typed, setTyped] = useState('')
  /** Why the last Add was refused, cleared as soon as the box is edited. */
  const [problem, setProblem] = useState<string | null>(null)

  function add() {
    const key = typed.trim().toLowerCase()
    // An empty box is not a mistake, it is somebody who has not typed yet:
    // pressing Add on it should do nothing rather than accuse them.
    if (key === '') return
    const refusal = environmentKeyProblem(key, value)
    if (refusal) {
      setProblem(refusal)
      return
    }
    onChange([...value, key])
    setTyped('')
    setProblem(null)
  }

  const describedBy =
    [wiring['aria-describedby'], problem ? problemId : null].filter(Boolean).join(' ') || undefined

  const chips =
    value.length > 0 ? (
      <ul aria-label={`Chosen ${label.toLowerCase()}`} className="flex flex-wrap gap-1">
        {value.map((key) => (
          <li key={key} className={TOKEN_CLASS}>
            {/* The name the API will give it, so the chip says what the
                environment switcher is about to read. The key is not
                repeated beside it: it is the same word in two type sizes. */}
            <span>{environmentNameFor(key)}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={TOKEN_REMOVE_CLASS}
              aria-label={`Remove ${environmentNameFor(key)}`}
              onClick={() => onChange(value.filter((chosen) => chosen !== key))}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    ) : null

  return (
    <div className="flex flex-col gap-2">
      {/* Add outside the field's border rather than inside it: the field is
          the list being edited, and the button is what edits it. */}
      <div className="flex items-start gap-2">
        <TokenField tokens={chips} invalid={problem !== null || wiring['aria-invalid']}>
          <Input
            {...wiring}
            aria-describedby={describedBy}
            aria-invalid={problem ? 'true' : wiring['aria-invalid']}
            aria-label={environmentCopy.addLabel}
            autoComplete="off"
            spellCheck={false}
            placeholder={environmentCopy.addPlaceholder}
            className={TOKEN_INPUT_CLASS}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value)
              setProblem(null)
            }}
            onBlur={onBlur}
            // Enter adds the key rather than submitting the form around it:
            // somebody who has just typed `staging` means to add `staging`, and
            // creating the project instead would create it without.
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              add()
            }}
          />
        </TokenField>
        <Button type="button" variant="outline" onClick={add}>
          Add
        </Button>
      </div>

      {problem ? (
        <p id={problemId} role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

type DefaultEnvironmentSelectProps = Omit<ComponentProps<'select'>, 'children'> &
  FieldWiring & {
    /** The chosen keys, which are the only ones a default may be. */
    environments: string[]
  }

/**
 * Which of the chosen environments the project publishes to and the dashboard
 * opens.
 *
 * A native select for `DefaultLocaleSelect`'s reason: the list is the handful
 * the person just chose, and the platform's own control labels and announces
 * itself. The current value is kept as an option even after its chip is
 * removed, so "keep the default or move it first" is a sentence the form can
 * show rather than a value that silently jumped.
 */
export function DefaultEnvironmentSelect({
  environments,
  ...field
}: DefaultEnvironmentSelectProps) {
  const current = typeof field.value === 'string' ? field.value : ''
  const options =
    current === '' || environments.includes(current) ? environments : [current, ...environments]

  return (
    <NativeSelect {...field}>
      {options.length === 0 ? <option value="">Add an environment first</option> : null}
      {options.map((key) => (
        <option key={key} value={key}>
          {environmentNameFor(key)} ({key})
        </option>
      ))}
    </NativeSelect>
  )
}
