import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { useLogin } from '@/api/hooks/auth'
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
 * flag the sign-up page sets so this page can say the account exists.
 *
 * The zod schema is handed to `validateSearch` as-is: zod 4 implements Standard
 * Schema, which the router reads natively, so there is no adapter to wrap it
 * in. Both are plain optional strings — `registered` is compared to `'1'` below
 * rather than parsed into a literal, because a hand-edited `?registered=yes`
 * should show one banner fewer, not an error page.
 */
const search = z.object({
  redirect: z.string().optional(),
  registered: z.string().optional(),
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
  const { redirect, registered } = Route.useSearch()
  const navigate = useNavigate()
  const login = useLogin()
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
      <p className="text-muted-foreground text-sm">
        No account yet?{' '}
        <Link to="/register" className="underline">
          Create one
        </Link>
      </p>
    </main>
  )
}
