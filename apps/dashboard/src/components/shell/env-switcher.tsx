import { useId } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

interface EnvSwitcherProps {
  environments: EnvironmentView[]
  /** The one the URL resolved to — never the raw `?env=`, which may name none. */
  env: EnvironmentView
}

/**
 * Switching to another environment: the `env` search parameter and nothing
 * else.
 *
 * `to: '.'` is the route the person is already on, so switching environments
 * while editing `/p/acme/content/landing/hero` leaves them on that document in
 * the other environment rather than dropping them back at the top of the
 * project — and because the choice lives in the URL, that view is a link
 * somebody can send.
 *
 * No `from`: without it the router resolves `.` against the current match, so
 * this works from every page under the project. Naming a `from` would pin it to
 * the shell route and switch to `/p/acme`.
 *
 * A hook of its own rather than a line in the component, so a second face of
 * the switch — the account menu carried one on a phone until §3.6 was amended
 * — cannot disagree with the header about what switching does.
 */
function useSwitchEnvironment() {
  const navigate = useNavigate()
  return (key: string) => {
    void navigate({ to: '.', search: (previous) => ({ ...previous, env: key }) })
  }
}

/**
 * Which environment the whole dashboard is looking at, in the header beside
 * the project it belongs to (spec §3.1).
 *
 * The label is a real `<label>`, hidden from sight rather than replaced by an
 * `aria-label`: in the sidebar it was visible, because a select showing "Main"
 * said nothing about what "Main" was. In the header it sits after the project
 * and a slash, the way a path reads, and that position is what says it — but a
 * screen reader does not see the slash, so the word stays in the markup and the
 * combobox keeps its name, "Environment".
 *
 * At every width (spec §3.6 as amended). On a phone the trigger is capped
 * narrower, and past the cap the name inside it truncates — the span is what
 * carries `truncate`, because the trigger lays its value out as a flex row and
 * a flex container's own text never gets an ellipsis. Under the cap it holds
 * its width (`shrink-0`, in the header): the environment is the half of the
 * path a person on a phone is here to read, and the project's name, which its
 * tile still identifies, is what gives way.
 */
export function EnvSwitcher({ environments, env }: EnvSwitcherProps) {
  const switchTo = useSwitchEnvironment()
  const id = useId()

  return (
    <div className="flex items-center">
      <label htmlFor={id} className="sr-only">
        Environment
      </label>
      <Select value={env.key} onValueChange={switchTo}>
        <SelectTrigger id={id} size="sm" className="max-w-32 sm:max-w-48">
          <SelectValue>
            <span className="truncate">{env.name}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {environments.map((environment) => (
            <SelectItem key={environment.id} value={environment.key}>
              {environment.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
