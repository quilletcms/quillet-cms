import type { ReactNode } from 'react'
import type { AuthOptionsView } from '@/api/hooks/auth'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { GitHubIcon, GoogleIcon } from './provider-icons'

/**
 * The providers the API says are on, GitHub first, and the divider that says
 * the form below is the other way in.
 *
 * Nothing at all while the options are in flight or failed, and nothing when
 * both are off: a divider with nothing above it would be dividing the form from
 * the heading. The password form never waits on this — it is the one way in
 * that needs no configuration, so it is drawn whatever the answer is.
 */
export function ProviderButtons({
  options,
  redirect,
}: {
  options: AuthOptionsView | undefined
  redirect?: string
}) {
  if (!options?.github && !options?.google) return null

  return (
    <>
      <div className="flex flex-col gap-2">
        {options.github ? (
          <ProviderLink
            provider="github"
            label={copy.continueWith('GitHub')}
            icon={<GitHubIcon />}
            redirect={redirect}
          />
        ) : null}
        {options.google ? (
          <ProviderLink
            provider="google"
            label={copy.continueWith('Google')}
            icon={<GoogleIcon />}
            redirect={redirect}
          />
        ) : null}
      </div>
      <div className="text-muted-foreground flex items-center gap-3 text-xs">
        <span className="bg-border h-px flex-1" />
        or with email
        <span className="bg-border h-px flex-1" />
      </div>
    </>
  )
}

/**
 * A link, not a button with a fetch: the route answers with a redirect to the
 * provider, and only a navigation can follow it. `redirect` is passed along
 * exactly as the guard wrote it; the API applies the same safety rule the
 * sign-in page does before it ever lands anybody on it.
 */
function ProviderLink({
  provider,
  label,
  icon,
  redirect,
}: {
  provider: 'github' | 'google'
  label: string
  icon: ReactNode
  redirect?: string
}) {
  const href = `/api/v1/auth/${provider}${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`
  return (
    <Button asChild variant="outline" className="h-10 w-full gap-2">
      <a href={href}>
        {icon}
        {label}
      </a>
    </Button>
  )
}
