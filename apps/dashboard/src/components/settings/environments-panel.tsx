import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { environmentsQuery, useCreateEnvironment } from '@/api/hooks/environments'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

/** The API's slug grammar, the same one a project's own key is held to. */
const KEY = /^[a-z0-9][a-z0-9-]*$/

const schema = z.object({
  key: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters.')
    .max(64, 'Use at most 64 characters.')
    .regex(KEY, 'Use lowercase letters, numbers and hyphens, starting with a letter or number.'),
  name: z.string().trim().min(1, 'Give the environment a name.'),
})

interface EnvironmentsPanelProps {
  slug: string
  /** Whether the person may add one. Owners may; everybody else only reads. */
  canManage: boolean
}

/**
 * The environments a project publishes into (spec §9.1).
 *
 * There is no delete and no rename, because the API offers neither: an
 * environment is what published content is addressed by, and taking one away
 * would strand every deployment reading from it.
 */
export function EnvironmentsPanel({ slug, canManage }: EnvironmentsPanelProps) {
  const environments = useQuery(environmentsQuery(slug))

  if (environments.isPending) return <LoadingState label="Loading environments" />
  if (environments.isError) {
    return <ErrorState error={environments.error} onRetry={() => void environments.refetch()} />
  }

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <div className="flex justify-end">
          <NewEnvironmentDialog slug={slug} />
        </div>
      ) : null}

      {environments.data.length === 0 ? (
        <EmptyState
          title="No environments"
          description="Every project is created with a main environment. This one has none, which is a problem only an owner can fix."
        />
      ) : (
        <ul className="divide-y rounded-xl border">
          {environments.data.map((environment) => (
            <li key={environment.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{environment.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {environment.key}
                </p>
              </div>
              {environment.isDefault ? (
                <Badge variant="secondary" className="ml-auto">
                  Default
                </Badge>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * Adding one, which is a key and a name.
 *
 * The content is unmounted with the dialog, so a key that was refused and then
 * abandoned is not still sitting in the box the next time it opens.
 */
function NewEnvironmentDialog({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New environment
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New environment</DialogTitle>
          <DialogDescription>
            The key is what the CLI pushes to and what delivery reads from — staging, preview.
          </DialogDescription>
        </DialogHeader>
        <NewEnvironmentForm slug={slug} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function NewEnvironmentForm({ slug, onDone }: { slug: string; onDone: () => void }) {
  const create = useCreateEnvironment(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { key: '', name: '' },
    mutate: (values) => create.mutateAsync(values),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="key"
        label="Key"
        help="Lowercase letters, numbers and hyphens; cannot be changed later."
      >
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Create environment
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
