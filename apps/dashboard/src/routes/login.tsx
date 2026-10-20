import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { authOptionsQuery, useLogin } from '@/api/hooks/auth'
import { AuthLayout } from '@/components/auth/auth-layout'
import { ProviderButtons } from '@/components/auth/provider-buttons'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { PasswordInput } from '@/components/form/password-input'
import { SubmitButton } from '@/components/form/submit-button'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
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
    <AuthLayout>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{copy.signIn}</h1>
        <p className="text-muted-foreground mt-1 text-sm">Welcome back to Quillet.</p>
      </div>
      {/* Above the providers: a refused provider sign-in is news about the
          buttons below it, and the one about a new account is news about the
          whole page. */}
      {registered === '1' ? <Banner tone="info">{copy.accountCreated}</Banner> : null}
      {error ? <Banner tone="error">{copy.oauthError(error, provider)}</Banner> : null}
      <ProviderButtons options={options} redirect={redirect} />
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="email" label="Email" helpPlacement="below">
          {(field) => <Input type="email" autoComplete="email" className="h-10" {...field} />}
        </Field>
        <Field control={form.control} name="password" label="Password" helpPlacement="below">
          {(field) => <PasswordInput autoComplete="current-password" className="h-10" {...field} />}
        </Field>
        <SubmitButton
          pending={pending}
          idle={copy.signIn}
          busy="Signing in…"
          className="h-10 w-full"
        />
      </ApiForm>
      {/* While `options` is still in flight it is undefined, and the line
          stays: a slow call must not flash the way in away. Only an answered
          `closed` takes it off. */}
      {options?.registration === 'closed' ? null : (
        <p className="text-muted-foreground text-sm">
          No account yet?{' '}
          <Link to="/register" className="text-foreground font-medium underline underline-offset-4">
            Create one
          </Link>
        </p>
      )}
    </AuthLayout>
  )
}
