import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

/**
 * The way to the Account page, beside the way out.
 *
 * Next to Sign out rather than in the project navigation, because what it
 * leads to is about the person and not about any project — and because the two
 * places somebody looks for "my account" are the corner their name is in and
 * the menu they sign out from, which here are the same corner.
 */
export function AccountLink() {
  return (
    <Button asChild variant="ghost">
      <Link to="/account">{copy.account}</Link>
    </Button>
  )
}
