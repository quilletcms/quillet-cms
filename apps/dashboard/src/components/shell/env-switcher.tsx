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
 * Which environment the whole dashboard is looking at.
 *
 * It changes the `env` search parameter and nothing else. `to: '.'` is the
 * route the person is already on, so switching environments while editing
 * `/p/acme/content/landing/hero` leaves them on that document in the other
 * environment rather than dropping them back at the top of the project — and
 * because the choice lives in the URL, that view is a link somebody can send.
 *
 * No `from`: without it the router resolves `.` against the current match, so
 * this one component works from every page under the project. Naming a `from`
 * would pin it to the shell route and switch to `/p/acme`.
 *
 * A visible label rather than an `aria-label`: a select showing "Main" says
 * nothing about what "Main" *is* to somebody who can see it, and the sidebar
 * has no other word for it.
 */
export function EnvSwitcher({ environments, env }: EnvSwitcherProps) {
  const navigate = useNavigate()
  const id = useId()

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Environment
      </label>
      <Select
        value={env.key}
        onValueChange={(key) => {
          void navigate({ to: '.', search: (previous) => ({ ...previous, env: key }) })
        }}
      >
        <SelectTrigger id={id} className="w-full">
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
