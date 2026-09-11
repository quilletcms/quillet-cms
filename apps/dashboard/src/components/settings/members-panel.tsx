import { useState } from 'react'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { errorMessage, isApiError } from '@/api/errors'
import { ROLES, useAddMember, useMembers, useRemoveMember, type Role } from '@/api/hooks/members'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { NativeSelect } from '@/components/ui/native-select'
import type { components } from '@/api/schema'

type MemberView = components['schemas']['MemberView']

/** What each role may do, so the picker is a decision rather than a guess. */
const ROLE_HELP: Record<MemberView['role'], string> = {
  viewer: 'Reads content and history.',
  editor: 'Writes and publishes content.',
  owner: 'Everything, including keys, members and the project itself.',
}

const schema = z.object({
  email: z.string().trim().min(1, 'Enter the email address they signed up with.'),
  role: z.enum(ROLES),
})

interface MembersPanelProps {
  slug: string
  /**
   * The caller's role, when the project has said. The listing is editor-and-
   * above, so a known viewer is told which role it needs instead of being sent
   * a request the API is about to refuse.
   */
  role: Role | undefined
  /** Whether the person may add and remove. Owners may; everybody else reads. */
  canManage: boolean
}

/**
 * Who is on the project, and what each of them may do (spec §9.1).
 *
 * Session-only on the API's side — an API key can never read this list, let
 * alone change it. A viewer is answered before the request: the project has
 * already said what they are, and the API's own 403 below stays only as the
 * backstop for a role the client could not work out.
 */
export function MembersPanel({ slug, role, canManage }: MembersPanelProps) {
  if (role === 'viewer') {
    return (
      <EmptyState
        title="You can't see the member list"
        description="You need the editor role to see who is on this project."
      />
    )
  }
  return <MembersList slug={slug} canManage={canManage} />
}

/** The list itself, for anybody the project did not already rule out. */
function MembersList({ slug, canManage }: Omit<MembersPanelProps, 'role'>) {
  const members = useMembers(slug)

  if (members.isPending) return <LoadingState label="Loading members" />
  if (members.isError) {
    // A 403 here is not a malfunction and must not be dressed as one: the
    // listing is editor-and-above, so being refused is the API answering the
    // question. Said in the dashboard's own words, with no Try again — trying
    // again is exactly what will not help.
    if (isApiError(members.error) && members.error.status === 403) {
      return (
        <EmptyState
          title="You can't see the member list"
          description="You need the editor role to see who is on this project."
        />
      )
    }
    return <ErrorState error={members.error} onRetry={() => void members.refetch()} />
  }

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <div className="flex justify-end">
          <AddMemberDialog slug={slug} />
        </div>
      ) : null}

      {members.data.length === 0 ? (
        <EmptyState
          title="Nobody here"
          description="A project always has at least one owner, so this list is never really empty — try loading it again."
        />
      ) : (
        <ul className="divide-y rounded-xl border">
          {members.data.map((member) => (
            <li key={member.userId} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{member.name}</p>
                <p className="truncate text-xs text-muted-foreground">{member.email}</p>
              </div>
              <Badge variant="secondary" className="ml-auto">
                {member.role}
              </Badge>
              {canManage ? <RemoveMember slug={slug} member={member} /> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * Taking somebody off the project.
 *
 * The refusal that matters here — the last owner — arrives as a 422 keyed to
 * `userId`, a field this screen has no input for. So it is shown inside the
 * dialog it was pressed from: a banner on the page behind a modal is a message
 * nobody can see, and this is the moment a person is deciding.
 */
function RemoveMember({ slug, member }: { slug: string; member: MemberView }) {
  const remove = useRemoveMember(slug)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" aria-label={`Remove ${member.name}`}>
          Remove
        </Button>
      }
      title="Remove this person from the project?"
      target={`${member.name} · ${member.email}`}
      description="They lose access to every environment immediately. Their documents and version history stay where they are."
      confirmLabel="Remove member"
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(member.userId)
        } catch (err) {
          setFailure(errorMessage(err))
          throw err
        }
      }}
      destructive
    />
  )
}

function AddMemberDialog({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          Add member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>
            They need an account here already — adding somebody does not send an invitation.
          </DialogDescription>
        </DialogHeader>
        <AddMemberForm slug={slug} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function AddMemberForm({ slug, onDone }: { slug: string; onDone: () => void }) {
  const add = useAddMember(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: '', role: 'editor' as const },
    mutate: (values) => add.mutateAsync(values),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="email" label="Email">
        {(field) => <Input type="email" autoComplete="off" {...field} />}
      </Field>
      <Field control={form.control} name="role" label="Role" help={ROLE_HELP[form.watch('role')]}>
        {(field) => (
          <NativeSelect {...field} value={String(field.value ?? '')}>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Add member
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
