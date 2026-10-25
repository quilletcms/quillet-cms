import { createFileRoute, Link, notFound, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { authOptionsQuery, useRegister } from '@/api/hooks/auth'
import { AuthLayout } from '@/components/auth/auth-layout'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { PasswordInput } from '@/components/form/password-input'
import { SubmitButton } from '@/components/form/submit-button'
import { useApiForm } from '@/components/form/use-api-form'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { useDocumentTitle } from '@/lib/use-document-title'

/**
 * The client-side rules are the API's own, in the API's own words — a password
 * one character short should be caught here without a round trip, and read the
 * same either way. Everything else the API decides (an address already taken,
 * above all) comes back as a 422 and `useApiForm` files it under its input.
 */
const schema = z.object({
  name: z.string().min(1, 'Enter your name.'),
  email: z.string().min(1, 'Enter your email address.').includes('@', {
    message: 'Enter a valid email address.',
  }),
  password: z.string().min(12, 'Use at least 12 characters.'),
})

export const Route = createFileRoute('/register')({
  /**
   * A closed door is checked before the form is drawn, so nobody fills it in
   * for nothing. While registration is closed this page does not exist: it is
   * the dashboard's "Page not found", not a redirect to sign in, because the
   * address should give away nothing about an instance that is not taking
   * sign-ups — the API answers 404 for the same reason. A failed check is not
   * a closed door: the form renders and the API's own answer decides.
   */
  beforeLoad: async ({ context }) => {
    const options = await context.queryClient.fetchQuery(authOptionsQuery()).catch(() => null)
    if (options?.registration === 'closed') throw notFound()
  },
  component: RegisterPage,
})

function RegisterPage() {
  const navigate = useNavigate()
  const register = useRegister()
  useDocumentTitle(copy.createAccount)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', email: '', password: '' },
    mutate: (values) => register.mutateAsync(values),
    // Creating an account does not create a session, so the only honest next
    // step is signing in — with a flag so the page can say what just happened.
    onSuccess: () => navigate({ to: '/login', search: { registered: '1' } }),
  })

  return (
    <AuthLayout>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{copy.createAccount}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          You will sign in with it straight afterwards.
        </p>
      </div>
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="name" label="Name" helpPlacement="below">
          {(field) => <Input autoComplete="name" className="h-10" {...field} />}
        </Field>
        <Field control={form.control} name="email" label="Email" helpPlacement="below">
          {(field) => <Input type="email" autoComplete="email" className="h-10" {...field} />}
        </Field>
        <Field
          control={form.control}
          name="password"
          label="Password"
          help="At least 12 characters."
          helpPlacement="below"
        >
          {(field) => <PasswordInput autoComplete="new-password" className="h-10" {...field} />}
        </Field>
        <SubmitButton
          pending={pending}
          idle={copy.createAccount}
          busy="Creating account…"
          className="h-10 w-full"
        />
      </ApiForm>
      <p className="text-muted-foreground text-sm">
        Already have an account?{' '}
        <Link to="/login" className="text-foreground font-medium underline underline-offset-4">
          {copy.signIn}
        </Link>
      </p>
    </AuthLayout>
  )
}
