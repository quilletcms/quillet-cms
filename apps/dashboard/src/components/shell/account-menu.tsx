import type { ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { LogOut, UserRound } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { useLogout, usePerson } from '@/api/hooks/auth'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { copy } from '@/lib/copy'
import { initials } from '@/lib/initials'

/**
 * The person, in the corner people look for themselves: a round button with
 * their initials, and behind it who they are signed in as, their Account page
 * and the way out (spec §3.1).
 *
 * `children` is what the header has no room for on a phone — the environment
 * switcher, today — drawn at the top of the menu below 640 px and hidden above
 * it, where the header shows it itself (spec §3.6). CSS rather than a media
 * query in script, so the two never disagree for a frame about which one is
 * there.
 *
 * Signing out keeps `SignOutButton`'s rules: only a success leaves for the
 * sign-in page, because a logout the server refused leaves the cookie alive,
 * and the refusal is said out loud in the API's own words. The sentence is
 * drawn beside the button rather than inside the menu: choosing an item closes
 * the menu, which would take the reason with it, and a menu may hold only
 * items — an alert inside one is a role it is not allowed to own. It stays
 * until the next attempt, as it did under the sidebar's button.
 */
export function AccountMenu({ children }: { children?: ReactNode }) {
  const me = usePerson()
  const navigate = useNavigate()
  const logout = useLogout()

  return (
    <div className="relative">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Account menu"
            className="rounded-full bg-foreground text-xs font-semibold text-background hover:bg-foreground/85 hover:text-background aria-expanded:bg-foreground/85 aria-expanded:text-background dark:hover:bg-foreground/85"
          >
            <span aria-hidden="true">{initials(me?.name || me?.email || '')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {children ? (
            <div className="sm:hidden">
              {children}
              <DropdownMenuSeparator />
            </div>
          ) : null}
          <DropdownMenuLabel className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm text-foreground">{me?.name}</span>
            <span className="truncate font-normal">{me?.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link to="/account">
              <UserRound aria-hidden="true" />
              {copy.account}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={logout.isPending}
            onSelect={() =>
              logout.mutate(undefined, {
                onSuccess: () => {
                  void navigate({ to: '/login' })
                },
              })
            }
          >
            <LogOut aria-hidden="true" />
            {copy.signOut}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {logout.isError ? (
        <p
          role="alert"
          className="absolute top-full right-0 z-40 mt-2 w-64 rounded-lg bg-popover p-3 text-sm text-destructive shadow-md ring-1 ring-foreground/10"
        >
          {errorMessage(logout.error)}
        </p>
      ) : null}
    </div>
  )
}
