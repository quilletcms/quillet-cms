import { useRef, useState, type ReactNode, type Ref } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowRightLeft, Plus } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import {
  environmentQuery,
  environmentsQuery,
  useCreateEnvironment,
  useDeleteEnvironment,
} from '@/api/hooks/environments'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PageHeader } from '@/components/page-header'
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
import { copy } from '@/lib/copy'
import { CloneDialog } from './clone-dialog'
import { EnvironmentDialog } from './environment-dialog'
import { NEW_ENVIRONMENT_KEY_HELP, newEnvironmentSchema } from './environment-fields'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

interface EnvironmentsPanelProps {
  slug: string
  /** Whether the person may add or delete one. Owners may; everybody else only reads. */
  canManage: boolean
  /** The environment the rest of the dashboard is looking at, from the shell's loader. */
  currentEnv: string
  /** Where to go if that one is deleted: the project's default, `main`. */
  defaultEnv: string
}

/**
 * The environments a project publishes into (spec §9.1).
 *
 * The key is what published content is addressed by, so it cannot be changed;
 * the name and the website preview URL can, through Edit, on every row. There
 * is a delete, for every environment but the default one, and it takes
 * everything in the environment with it — so the confirmation counts what goes
 * before it asks.
 *
 * It is also where the two ways into a promotion are (§9.8): Clone on every
 * row, which starts an environment as a copy of that one, and Compare &
 * promote in the header, which opens the promote screen on the environment the
 * dashboard is currently looking at. Both are an owner's, as creating and
 * deleting an environment are.
 *
 * A page header in every state (dashboard redesign §5.7), with Compare &
 * promote and New environment — the primary, last — once there is a list for
 * them to act beside; then the list as a table in a card.
 */
export function EnvironmentsPanel({
  slug,
  canManage,
  currentEnv,
  defaultEnv,
}: EnvironmentsPanelProps) {
  const environments = useQuery(environmentsQuery(slug))
  // Where focus goes when a row has just deleted itself: its own Delete button
  // leaves with the row, so the default — back to whatever opened the dialog —
  // is a node that is on its way out of the document, and focus lands on the
  // body at the top of the page. This is the one control on the panel that is
  // always there for somebody who is allowed to delete.
  const addEnvironment = useRef<HTMLButtonElement>(null)
  // What was cloned from what, for this session and no longer (§9.8). The API
  // records it on the promotion trail rather than on the environment, so there
  // is nothing to read it back from after a reload — which is right: it is
  // news about what just happened, not a property of the environment.
  const [clonedFrom, setClonedFrom] = useState<Record<string, string>>({})

  if (environments.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <EnvironmentsHeader />
        <LoadingState label="Loading environments" />
      </div>
    )
  }
  if (environments.isError) {
    return (
      <div className="flex flex-col gap-6">
        <EnvironmentsHeader />
        <ErrorState error={environments.error} onRetry={() => void environments.refetch()} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <EnvironmentsHeader
        actions={
          canManage ? (
            <>
              {/* Beside New environment rather than on a row, because the
                  screen it opens is about the environment the dashboard is
                  already on: the target is `?env=`, carried the way every link
                  in the shell carries it (§9.1). */}
              <Button asChild variant="outline">
                <Link
                  to="/p/$project/promote"
                  params={{ project: slug }}
                  search={{ env: currentEnv === defaultEnv ? undefined : currentEnv }}
                >
                  <ArrowRightLeft aria-hidden="true" />
                  {copy.promote.compareAndPromote}
                </Link>
              </Button>
              <NewEnvironmentDialog slug={slug} triggerRef={addEnvironment} />
            </>
          ) : undefined
        }
      />

      {environments.data.length === 0 ? (
        <EmptyState
          title="No environments"
          description="Every project is created with a main environment. This one has none, which is a problem only an owner can fix."
        />
      ) : (
        // `relative`, so the scroller is the containing block for the
        // `sr-only` header inside it — the webhooks table's reason.
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Environments</caption>
            <thead className="hidden border-b bg-muted/40 text-xs text-on-muted sm:table-header-group">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Environment
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Website preview
                </th>
                {/* Only for somebody who has something to do on a row, as on
                    Members: otherwise a column of empty cells. */}
                {canManage ? (
                  <th scope="col" className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {environments.data.map((environment) => (
                <tr key={environment.id}>
                  {/* The name, with the default marked beside it; then the key
                      as the row's muted line, which on a phone also carries
                      the preview URL the hidden column holds (spec §3.6). */}
                  <td className="px-4 py-3">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{environment.name}</span>
                      {environment.isDefault ? <Badge variant="secondary">Default</Badge> : null}
                    </p>
                    <p data-testid="stacked" className="text-xs break-all text-muted-foreground">
                      <span className="font-mono">{environment.key}</span>
                      <span className="sm:hidden">
                        {` · ${environment.previewUrl ?? 'No website preview'}`}
                      </span>
                    </p>
                    {clonedFrom[environment.key] ? (
                      <p className="text-xs text-muted-foreground">
                        {copy.clone.clonedFrom(clonedFrom[environment.key])}
                      </p>
                    ) : null}
                  </td>
                  {/* Whether the editor's "On website" has somewhere to go, which
                      is the question that sends somebody here (§5.3). */}
                  <td className="hidden px-4 py-3 sm:table-cell">
                    {environment.previewUrl ? (
                      <span
                        className="block max-w-64 truncate font-mono text-xs"
                        title={environment.previewUrl}
                      >
                        {environment.previewUrl}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not set</span>
                    )}
                  </td>
                  {canManage ? (
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <CloneDialog
                          slug={slug}
                          environment={environment}
                          onCloned={(key, from) =>
                            setClonedFrom((previous) => ({ ...previous, [key]: from }))
                          }
                        />
                        <EnvironmentDialog slug={slug} environment={environment} />
                        {/* Every environment but the default one: Delete is the
                            only thing forbidden on it. */}
                        {environment.isDefault ? null : (
                          <DeleteEnvironment
                            slug={slug}
                            environment={environment}
                            current={environment.key === currentEnv}
                            defaultEnv={defaultEnv}
                            onGone={() => addEnvironment.current?.focus()}
                          />
                        )}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/**
 * The page's header. The sentence is the create form's, about what an
 * environment is, since the list under it is where somebody comes to decide
 * whether they need another.
 */
function EnvironmentsHeader({ actions }: { actions?: ReactNode }) {
  return (
    <PageHeader
      title="Environments"
      description="Each one is a separate copy of the content with its own delivery URL."
      actions={actions}
    />
  )
}

/**
 * Adding one, which is a key and a name.
 *
 * The content is unmounted with the dialog, so a key that was refused and then
 * abandoned is not still sitting in the box the next time it opens.
 */
function NewEnvironmentDialog({
  slug,
  triggerRef,
}: {
  slug: string
  /** So a deleted row's focus has somewhere to go — see the panel's ref. */
  triggerRef?: Ref<HTMLButtonElement>
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={triggerRef}>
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
  const router = useRouter()
  const { form, submit, banner, pending } = useApiForm({
    schema: newEnvironmentSchema,
    defaultValues: { key: '', name: '' },
    mutate: (values) => create.mutateAsync(values),
    onSuccess: async () => {
      // The shell read the list through its loader before this dialog opened,
      // so without this the environment switcher would go on offering only the
      // environments the page was loaded with — see `useDeleteEnvironment`.
      await router.invalidate()
      onDone()
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="key" label="Key" help={NEW_ENVIRONMENT_KEY_HELP}>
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

/** "Its 42 documents and 2 keys go with it." */
function whatGoes(documents: number, keys: number): string {
  const count = (n: number, noun: string) => `${n} ${n === 1 ? noun : `${noun}s`}`
  return `Its ${count(documents, 'document')} and ${count(keys, 'key')} go with it.`
}

interface DeleteEnvironmentProps {
  slug: string
  environment: EnvironmentView
  /** Whether this is the environment the dashboard is currently looking at. */
  current: boolean
  defaultEnv: string
  /** Called on the way out of a delete that worked, to place focus. */
  onGone: () => void
}

/**
 * The last stop before an environment and everything in it is gone.
 *
 * The counts are asked for when the dialog opens, not when the list renders:
 * a list of five environments should not cost five extra requests for a
 * question nobody has asked yet. Until they arrive the button is held —
 * "delete 42 documents" is a different decision from "delete", and the
 * dialog must not let the second be made in place of the first. A count
 * that failed is retried from inside the dialog, for the same reason a
 * refusal is shown there: a modal covers the page behind it.
 *
 * If the environment being deleted is the one the URL names, the URL is
 * moved to the default before the loader re-runs; it would fall back on its
 * own, but a `?env=` naming something that was just deleted is a link that
 * lies, and the person deleting it is the one most likely to share it. The
 * router is invalidated either way: the shell loaded the list of environments
 * before any of this, and the switcher it draws them in would otherwise go on
 * offering one the API no longer has.
 */
function DeleteEnvironment({
  slug,
  environment,
  current,
  defaultEnv,
  onGone,
}: DeleteEnvironmentProps) {
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // A ref rather than state: it is read from a focus event that Radix fires on
  // the way out of the dialog, and a render is not guaranteed to have landed
  // between the delete resolving and that event.
  const gone = useRef(false)
  const counts = useQuery({ ...environmentQuery(slug, environment.key), enabled: open })
  const remove = useDeleteEnvironment(slug)
  const navigate = useNavigate()
  const router = useRouter()

  // Success first, then a failure that is not already being retried: TanStack
  // keeps `isError` true while a refetch after an error is in flight, and that
  // moment should read as counting rather than as the failure it is replacing.
  let description: ReactNode
  let countFailure: string | null = null
  let retry: ReactNode = null
  if (counts.isSuccess) {
    description = `${whatGoes(counts.data.documents, counts.data.keys)} This cannot be undone.`
  } else if (counts.isError && !counts.isFetching) {
    // Through the dialog's error slot rather than its description: the two
    // sentences a count produces are the answer to a question somebody is
    // waiting for, and the description announces those politely — but a count
    // that failed says the button they came to press is not going to work,
    // which is an alert. The API's own sentence after ours, because they are
    // different news: a 404 here is somebody else having deleted it first, and
    // pressing Try again will never succeed — which "could not count" alone
    // does not say.
    countFailure = `Could not count what goes with it. ${errorMessage(counts.error)}`
    description = undefined
    retry = (
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0"
        onClick={() => void counts.refetch()}
      >
        {copy.tryAgain}
      </Button>
    )
  } else {
    description = 'Counting its documents and keys…'
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) gone.current = false
        else setFailure(null)
      }}
      onCloseAutoFocus={(event) => {
        if (!gone.current) return
        event.preventDefault()
        onGone()
      }}
      trigger={
        // The destructive text colour on a quiet button (dashboard redesign
        // §5.7); the confirmation's own button is the filled one.
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          aria-label={`Delete ${environment.name}`}
        >
          Delete
        </Button>
      }
      title={`Delete ${environment.key}?`}
      target={`${environment.name} · ${environment.key}`}
      description={description}
      action={retry}
      confirmLabel="Delete environment"
      confirmDisabled={!counts.isSuccess}
      // At most one of the two is ever set: the delete cannot be attempted
      // until the count has landed, so a delete that failed is a count that
      // did not.
      error={failure ?? countFailure}
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(environment.key)
        } catch (err) {
          // Rethrown so the dialog stays open: the message belongs where the
          // button that failed is, not on a page hidden behind it.
          setFailure(errorMessage(err))
          throw err
        }
        gone.current = true
        // Past the point where anything can be reported: the environment is
        // gone, so a navigation that somehow refused must not be shown as a
        // delete that failed — that is a modal over a row nobody can see.
        try {
          if (current) {
            await navigate({ to: '.', search: (previous) => ({ ...previous, env: defaultEnv }) })
          }
        } catch {
          // The shell resolves an unknown `?env=` to the default anyway, so the
          // screen is still right; only the address bar is behind.
        }
        void router.invalidate()
      }}
      destructive
    />
  )
}
