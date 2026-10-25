import { useRef } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { LogOut, Search, UserRound, X } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { buildLabel, useAbout } from '@/api/hooks/about'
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
import { BELOW_SM, useMediaQuery } from '@/lib/use-media-query'

/**
 * The person, in the corner people look for themselves: a round button with
 * their initials, and behind it who they are signed in as, their Account page
 * and the way out (spec §3.1). The same menu on every signed-in page, inside a
 * project or outside one (`AppHeader`, §5.1).
 *
 * `onSearch` is quick open, which the header has no room for on a phone: an
 * item at the top of the menu below 640 px, where the header hides its own
 * (spec §3.6). Rendered only below 640 px rather than hidden with CSS above
 * it: a hidden item is still an item, and typing a letter in a wide window's
 * menu landed on "Search content". The environment switcher used to move here
 * too, and was taken back out (§3.6 as amended): a switch behind a menu named
 * after the person was not where anybody on a phone looked for it.
 *
 * The last line says which build of Quillet this is — the version a release
 * tags the image with and, when the image recorded it, the commit — for
 * whoever is looking at a deployment and wondering what is running on it. A
 * label rather than an item, because there is nothing to choose; and drawn
 * only once the API has said, since a menu that guessed would be wrong exactly
 * when the answer matters.
 *
 * Quick open's dialog is opened once the menu has closed and handed focus back
 * to its button, not from the item itself: a dialog remembers what was focused
 * when it opened, to give focus back when it closes, and the item is gone by
 * then — an Escape would leave the person on `<body>` rather than where they
 * opened the menu from.
 *
 * Signing out leaves for the sign-in page only on success: a logout the
 * server refused leaves the cookie alive, and showing the sign-in page over a
 * session that still works would be a lie found out on the next click — so
 * the refusal is said out loud, in the API's own words. `mutate` with a
 * callback rather than `await mutateAsync()`, whose rejection out of a menu
 * handler would be a console error nobody reads; the hook clears the cache.
 *
 * The refusal is drawn beside the button rather than inside the menu: choosing
 * an item closes the menu, which would take the reason with it, and a menu may
 * hold only items — an alert inside one is a role it is not allowed to own.
 *
 * Beside the button means over the top of the page, where the editor keeps
 * Save and Publish, so it cannot be allowed to stay there for good: it has a
 * Dismiss of its own, which hands focus back to the button it came from, and
 * opening the menu again clears it — the person is about to try again, and
 * the answer to that attempt is the one worth showing.
 *
 * Not modal, the trade every menu in this dashboard makes: a modal one puts
 * `aria-hidden` over the whole page behind it, focusable controls and all,
 * which axe reports as `aria-hidden-focus`.
 */
export function AccountMenu({
  onSearch,
}: {
  /** Opens quick open; drawn as an item below 640 px only (spec §3.6). */
  onSearch?: () => void
}) {
  const me = usePerson()
  const about = useAbout()
  const navigate = useNavigate()
  const logout = useLogout()
  const trigger = useRef<HTMLButtonElement>(null)
  const searchOnClose = useRef(false)
  const phone = useMediaQuery(BELOW_SM)

  return (
    <div className="relative">
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open && logout.isError) logout.reset()
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon"
            aria-label="Account menu"
            // Dark on light, as the mockups draw it, and a muted fill with a
            // hairline on dark: the foreground there is near white, and a white
            // disc was the brightest thing in the header (content-dark.png).
            className="rounded-full bg-foreground text-xs font-semibold text-background hover:bg-foreground/85 hover:text-background aria-expanded:bg-foreground/85 aria-expanded:text-background dark:bg-muted dark:text-foreground dark:ring-1 dark:ring-border dark:hover:bg-muted/70 dark:hover:text-foreground dark:aria-expanded:bg-muted/70 dark:aria-expanded:text-foreground"
          >
            <span aria-hidden="true">{initials(me?.name || me?.email || '')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-64"
          onCloseAutoFocus={() => {
            // Before Radix puts focus back on the button, so the dialog that
            // opens next finds it there.
            if (!searchOnClose.current) return
            searchOnClose.current = false
            onSearch?.()
          }}
        >
          {phone && onSearch ? (
            <>
              <DropdownMenuItem onSelect={() => (searchOnClose.current = true)}>
                <Search aria-hidden="true" />
                Search content
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuLabel className="flex min-w-0 flex-col gap-0.5">
            {me?.name ? <span className="truncate text-sm text-foreground">{me.name}</span> : null}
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
          {about.data ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="font-normal">
                <span title={about.data.revision ?? undefined}>{buildLabel(about.data)}</span>
              </DropdownMenuLabel>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {logout.isError ? (
        <div className="absolute top-full right-0 z-40 mt-2 flex w-72 items-start gap-2 rounded-lg bg-popover p-3 shadow-md ring-1 ring-foreground/10">
          <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">
            {errorMessage(logout.error)}
          </p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            onClick={() => {
              logout.reset()
              trigger.current?.focus()
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  )
}
