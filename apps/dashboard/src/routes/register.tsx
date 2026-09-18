import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { authOptionsQuery, useRegister } from '@/api/hooks/auth'
import { QuilletLogo } from '@/components/brand/logo'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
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
   * for a 403. A failed check is not a closed door: the form renders and the
   * API's own answer decides.
   */
  beforeLoad: async ({ context }) => {
    const options = await context.queryClient.fetchQuery(authOptionsQuery()).catch(() => null)
    if (options?.registration === 'closed') throw redirect({ to: '/login' })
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
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <QuilletLogo markClassName="size-8" className="gap-2.5 text-xl" />
      <h1 className="text-2xl font-semibold">{copy.createAccount}</h1>
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="name" label="Name">
          {(field) => <Input autoComplete="name" {...field} />}
        </Field>
        <Field control={form.control} name="email" label="Email">
          {(field) => <Input type="email" autoComplete="email" {...field} />}
        </Field>
        <Field
          control={form.control}
          name="password"
          label="Password"
          help="At least 12 characters."
        >
          {(field) => <Input type="password" autoComplete="new-password" {...field} />}
        </Field>
        <Button type="submit" disabled={pending} className="w-full">
          {copy.createAccount}
        </Button>
      </ApiForm>
      <p className="text-muted-foreground text-sm">
        Already have an account?{' '}
        <Link to="/login" className="underline">
          {copy.signIn}
        </Link>
      </p>
    </main>
  )
}
