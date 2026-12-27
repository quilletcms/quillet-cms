import { useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { errorMessage } from '@/api/errors'
import {
  useAccess,
  useDeleteGroup,
  type AccessGroupView,
  type AccessLimitView,
} from '@/api/hooks/access'
import { keysQuery } from '@/api/hooks/keys'
import { AccessDialog } from '@/components/access/access-dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PageHeader } from '@/components/page-header'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { TableCard, TableHead, WIDE_CELL } from '@/components/table-card'
import { copy } from '@/lib/copy'
import { GroupDialog } from './group-dialog'
import type { components } from '@/api/schema'

type KeyView = components['schemas']['KeyView']

interface AccessPanelProps {
  slug: string
  /** Whether the person may change access. Owners may; everybody else reads it. */
  canManage: boolean
}

/** Which limit the dialog is on: a kind and a path, or a new folder limit. */
type Target = { kind: AccessLimitView['kind']; path: string | null }

const HEAD_CELL = 'px-4 py-2.5 font-medium'

/**
 * Which delivery keys read a folder or a data lake.
 *
 * Every role sees the groups and the limits, as every role sees the
 * environments: an editor putting content somewhere has to know who reads it
 * there. Only an owner changes them, because a change decides what a
 * credential outside the project can read — so anybody else gets the tables
 * without their controls, and one line saying which role the controls need.
 *
 * An owner also sees which live keys are in each group, from the keys
 * listing, which is an owner's alone.
 */
export function AccessPanel({ slug, canManage }: AccessPanelProps) {
  const access = useAccess(slug)
  const keys = useQuery({ ...keysQuery(slug), enabled: canManage })
  // The target outlives `open`, so the dialog keeps its title and description
  // while it closes rather than flipping to the new-folder ones.
  const [target, setTarget] = useState<Target>({ kind: 'folder', path: null })
  const [open, setOpen] = useState(false)
  // Where focus goes when a group has just been deleted: its row and its
  // Delete button leave together, and New group is always there for an owner.
  const newGroup = useRef<HTMLButtonElement>(null)
  // And where it goes when a limit made public takes its row, and its Change
  // button, with it.
  const limitFolder = useRef<HTMLButtonElement>(null)

  if (access.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <AccessHeader />
        <LoadingState label={copy.access.loading} />
      </div>
    )
  }
  if (access.isError) {
    return (
      <div className="flex flex-col gap-6">
        <AccessHeader />
        <ErrorState error={access.error} onRetry={() => void access.refetch()} />
      </div>
    )
  }

  const { groups, limits } = access.data
  const edit = (next: Target) => {
    setTarget(next)
    setOpen(true)
  }
  const targetGone =
    target.path !== null &&
    !limits.some((limit) => limit.kind === target.kind && limit.path === target.path)

  return (
    <div className="flex flex-col gap-6">
      <AccessHeader
        actions={
          canManage ? (
            <>
              <Button
                ref={limitFolder}
                variant="outline"
                onClick={() => edit({ kind: 'folder', path: null })}
              >
                {copy.access.limitFolder}
              </Button>
              <GroupDialog slug={slug} triggerRef={newGroup} />
            </>
          ) : undefined
        }
      />
      {canManage ? null : <p className="text-sm text-muted-foreground">{copy.access.ownerOnly}</p>}

      <section aria-labelledby="access-groups" className="flex flex-col gap-3">
        <h2 id="access-groups" className="font-heading text-lg font-medium">
          {copy.access.groupsHeading}
        </h2>
        {canManage && groups.length > 0 && keys.isError && !keys.isFetching ? (
          <Banner
            tone="error"
            action={
              <Button type="button" variant="outline" size="sm" onClick={() => void keys.refetch()}>
                {copy.tryAgain}
              </Button>
            }
          >
            {`${copy.access.keysFailed} ${errorMessage(keys.error)}`}
          </Banner>
        ) : null}
        {groups.length === 0 ? (
          <EmptyState
            title={copy.access.noGroupsTitle}
            description={copy.access.noGroupsDescription}
          />
        ) : (
          <TableCard>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{copy.access.groupsTable}</caption>
              <TableHead className="text-on-muted">
                <tr>
                  <th scope="col" className={HEAD_CELL}>
                    {copy.access.columns.name}
                  </th>
                  {canManage ? (
                    <th scope="col" className={HEAD_CELL}>
                      {copy.access.columns.keys}
                    </th>
                  ) : null}
                  {canManage ? (
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">{copy.access.columns.actions}</span>
                    </th>
                  ) : null}
                </tr>
              </TableHead>
              <tbody className="divide-y">
                {groups.map((group) => (
                  <GroupRow
                    key={group.id}
                    slug={slug}
                    group={group}
                    canManage={canManage}
                    keys={keys.data}
                    onGone={() => newGroup.current?.focus()}
                  />
                ))}
              </tbody>
            </table>
          </TableCard>
        )}
      </section>

      <section aria-labelledby="access-limits" className="flex flex-col gap-3">
        <h2 id="access-limits" className="font-heading text-lg font-medium">
          {copy.access.limitsHeading}
        </h2>
        {limits.length === 0 ? (
          <EmptyState
            title={copy.access.noLimitsTitle}
            description={copy.access.noLimitsDescription}
          />
        ) : (
          <TableCard>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{copy.access.limitsHeading}</caption>
              <TableHead className="text-on-muted">
                <tr>
                  <th scope="col" className={HEAD_CELL}>
                    {copy.access.columns.path}
                  </th>
                  <th scope="col" className={HEAD_CELL}>
                    {copy.access.columns.kind}
                  </th>
                  <th scope="col" className={HEAD_CELL}>
                    {copy.access.columns.groups}
                  </th>
                  {canManage ? (
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">{copy.access.columns.actions}</span>
                    </th>
                  ) : null}
                </tr>
              </TableHead>
              <tbody className="divide-y">
                {limits.map((limit) => (
                  <tr key={`${limit.kind}:${limit.path}`}>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs break-all">{limit.path}</span>
                      {/* On a phone, the kind the hidden column holds. */}
                      <span className="block text-xs text-muted-foreground sm:hidden">
                        {copy.access.kind[limit.kind]}
                      </span>
                    </td>
                    <td className={WIDE_CELL}>{copy.access.kind[limit.kind]}</td>
                    <td className="px-4 py-3">
                      {limit.groups.length === 0 ? (
                        <span className="text-muted-foreground">{copy.access.noGroupsOnLimit}</span>
                      ) : (
                        <span className="font-mono text-xs">{limit.groups.join(', ')}</span>
                      )}
                    </td>
                    {canManage ? (
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={copy.access.changeLabel(limit.path)}
                          onClick={() => edit({ kind: limit.kind, path: limit.path })}
                        >
                          {copy.access.change}
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}
      </section>

      {canManage ? (
        <AccessDialog
          slug={slug}
          kind={target.kind}
          path={target.path}
          open={open}
          onOpenChange={setOpen}
          returnFocus={targetGone ? limitFolder : undefined}
        />
      ) : null}
    </div>
  )
}

/** The page's header in every state, with an owner's actions once there is a page to act on. */
function AccessHeader({ actions }: { actions?: ReactNode }) {
  return (
    <PageHeader title={copy.access.title} description={copy.access.description} actions={actions} />
  )
}

interface GroupRowProps {
  slug: string
  group: AccessGroupView
  canManage: boolean
  /** The project's keys, for an owner once they have arrived. */
  keys: KeyView[] | undefined
  /** Called on the way out of a delete that worked, to place focus. */
  onGone: () => void
}

/**
 * One group: its name and, for an owner, the live keys in it, Rename and
 * Delete. A refused delete — `group_in_use` — keeps the dialog open on the
 * API's own sentence, which says what to move first.
 */
function GroupRow({ slug, group, canManage, keys, onGone }: GroupRowProps) {
  const remove = useDeleteGroup(slug)
  const [failure, setFailure] = useState<string | null>(null)
  const gone = useRef(false)
  const members = keys
    ?.filter((key) => key.group === group.name && key.revokedAt === null)
    .map((key) => key.name)

  return (
    <tr>
      <td className="px-4 py-3 font-mono text-xs">{group.name}</td>
      {canManage ? (
        <td className="px-4 py-3">
          {members === undefined ? null : members.length === 0 ? (
            <span className="text-muted-foreground">{copy.access.noKeysInGroup}</span>
          ) : (
            members.join(', ')
          )}
        </td>
      ) : null}
      {canManage ? (
        <td className="px-4 py-3">
          <div className="flex items-center justify-end gap-1">
            <GroupDialog slug={slug} group={group.name} />
            <ConfirmDialog
              onOpenChange={(open) => {
                if (open) gone.current = false
                else setFailure(null)
              }}
              onCloseAutoFocus={(event) => {
                if (!gone.current) return
                event.preventDefault()
                onGone()
              }}
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  aria-label={copy.access.deleteLabel(group.name)}
                >
                  {copy.access.delete}
                </Button>
              }
              title={copy.access.deleteTitle}
              target={group.name}
              description={copy.access.deleteDescription}
              confirmLabel={copy.access.deleteGroup}
              error={failure}
              onConfirm={async () => {
                setFailure(null)
                try {
                  await remove.mutateAsync(group.name)
                } catch (err) {
                  // Rethrown so the dialog stays open on the API's sentence.
                  setFailure(errorMessage(err))
                  throw err
                }
                gone.current = true
              }}
              destructive
            />
          </div>
        </td>
      ) : null}
    </tr>
  )
}
