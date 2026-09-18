import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { authOptionsQuery, useLogin } from '@/api/hooks/auth'
import { QuilletLogo } from '@/components/brand/logo'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { safeRedirect } from '@/lib/safe-redirect'
import { useDocumentTitle } from '@/lib/use-document-title'

/**
 * `redirect` is where the guard interrupted the person; `registered` is the
 * flag the sign-up page sets so this page can say the account exists, and
 * `error`/`provider` are what a refused provider sign-in comes back with.
 *
 * The zod schema is handed to `validateSearch` as-is: zod 4 implements Standard
 * Schema, which the router reads natively, so there is no adapter to wrap it
 * in. All four are plain optional strings — `registered` is compared to `'1'`
 * below rather than parsed into a literal, because a hand-edited
 * `?registered=yes` should show one banner fewer, not an error page. `error`
 * is loose for the same reason and one more: a refusal code this build has
 * never heard of still has a sentence, which is `copy.oauthError`'s default.
 */
const search = z.object({
  redirect: z.string().optional(),
  registered: z.string().optional(),
  error: z.string().optional(),
  provider: z.string().optional(),
})

const schema = z.object({
  email: z.string().min(1, 'Enter your email address.'),
  password: z.string().min(1, 'Enter your password.'),
})

export const Route = createFileRoute('/login')({
  validateSearch: search,
  component: LoginPage,
})

function LoginPage() {
  const { redirect, registered, error, provider } = Route.useSearch()
  const navigate = useNavigate()
  const login = useLogin()
  const { data: options } = useQuery(authOptionsQuery())
  useDocumentTitle(copy.signIn)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: '', password: '' },
    mutate: (values) => login.mutateAsync(values),
    // `href` rather than `to`: the destination is a path read off the URL, not
    // one of the router's known routes, and `safeRedirect` is what makes it
    // safe to follow.
    onSuccess: () => navigate({ href: safeRedirect(redirect) }),
  })

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      {/* The one screen a person can reach without being signed in, so the one
          screen that has to say what they are signing in to. */}
      <QuilletLogo markClassName="size-8" className="gap-2.5 text-xl" />
      <h1 className="text-2xl font-semibold">{copy.signIn}</h1>
      {registered === '1' ? <Banner tone="info">{copy.accountCreated}</Banner> : null}
      {error ? <Banner tone="error">{copy.oauthError(error, provider)}</Banner> : null}
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="email" label="Email">
          {(field) => <Input type="email" autoComplete="email" {...field} />}
        </Field>
        <Field control={form.control} name="password" label="Password">
          {(field) => <Input type="password" autoComplete="current-password" {...field} />}
        </Field>
        <Button type="submit" disabled={pending} className="w-full">
          {copy.signIn}
        </Button>
      </ApiForm>
      {options?.github || options?.google ? (
        <div className="flex flex-col gap-2">
          {options.github ? (
            <ProviderLink
              provider="github"
              label={copy.continueWith('GitHub')}
              redirect={redirect}
            />
          ) : null}
          {options.google ? (
            <ProviderLink
              provider="google"
              label={copy.continueWith('Google')}
              redirect={redirect}
            />
          ) : null}
        </div>
      ) : null}
      {/* While `options` is still in flight it is undefined, and the line
          stays: a slow call must not flash the way in away. Only an answered
          `closed` takes it off. */}
      {options?.registration === 'closed' ? null : (
        <p className="text-muted-foreground text-sm">
          No account yet?{' '}
          <Link to="/register" className="underline">
            Create one
          </Link>
        </p>
      )}
    </main>
  )
}

/**
 * A link, not a button with a fetch: the route answers with a redirect to the
 * provider, and only a navigation can follow it. `redirect` is passed along
 * exactly as the guard wrote it; the API applies the same safety rule this
 * page does before it ever lands anybody on it.
 */
function ProviderLink({
  provider,
  label,
  redirect,
}: {
  provider: 'github' | 'google'
  label: string
  redirect?: string
}) {
  const href = `/api/v1/auth/${provider}${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`
  return (
    <Button asChild variant="outline" className="w-full">
      <a href={href}>{label}</a>
    </Button>
  )
}
