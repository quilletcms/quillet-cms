import { useNavigate } from '@tanstack/react-router'
import { errorMessage } from '@/api/errors'
import { useLogout } from '@/api/hooks/auth'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

/**
 * Ends the session and takes the person to the sign-in page.
 *
 * Only on success. A logout that the server refused leaves the cookie alive,
 * and showing the sign-in page over a session that still works would be a lie
 * the person only discovers on their next click — so the failure is said out
 * loud instead, and they stay where they are. In the API's own words where it
 * has them: "the session store is unreachable" tells somebody more than a
 * sentence written before anything had gone wrong.
 *
 * `mutate` with a callback rather than `await mutateAsync()`: the promise from
 * `mutateAsync` rejects on failure, and an unhandled rejection out of a click
 * handler is a console error nobody reads. The hook itself clears the cache.
 */
export function SignOutButton() {
  const navigate = useNavigate()
  const logout = useLogout()

  return (
    <>
      <Button
        variant="ghost"
        disabled={logout.isPending}
        onClick={() =>
          logout.mutate(undefined, {
            onSuccess: () => {
              void navigate({ to: '/login' })
            },
          })
        }
      >
        {copy.signOut}
      </Button>
      {logout.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(logout.error)}
        </p>
      ) : null}
    </>
  )
}
