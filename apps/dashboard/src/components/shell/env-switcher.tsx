import { useId } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'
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
 * A hook rather than inside one component, because the switch has two faces —
 * the header's select and, on a phone, a group at the top of the account menu
 * (spec §3.6) — and they must not disagree about what switching does.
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
        <SelectTrigger id={id} size="sm" className="max-w-48">
          <SelectValue />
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

/**
 * The same switch as menu items, for the top of the account menu on a phone,
 * where the header has no room for the select (spec §3.6).
 *
 * Radio items rather than the select nested in the menu: a menu may hold only
 * items, groups and separators, and a combobox inside one would be a second
 * widget fighting the menu for the same arrow keys. As radios the environments
 * are part of the menu itself, reached like everything else in it, with the
 * current one checked. The group is named by its visible label.
 */
export function EnvMenuGroup({ environments, env }: EnvSwitcherProps) {
  const switchTo = useSwitchEnvironment()
  const id = useId()

  return (
    <>
      <DropdownMenuLabel id={id}>Environment</DropdownMenuLabel>
      <DropdownMenuRadioGroup aria-labelledby={id} value={env.key} onValueChange={switchTo}>
        {environments.map((environment) => (
          <DropdownMenuRadioItem key={environment.id} value={environment.key}>
            {environment.name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  )
}
