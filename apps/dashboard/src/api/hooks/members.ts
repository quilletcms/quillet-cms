import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { projectQuery } from './projects'
import type { components, operations } from '../schema'

type MemberView = components['schemas']['MemberView']
type AddBody = operations['members.add']['requestBody']['content']['application/json']

export type Role = MemberView['role']

/** The three roles, weakest first — the order the picker offers them in. */
export const ROLES = ['viewer', 'editor', 'owner'] as const

const MEMBERS = '/api/v1/projects/{project}/members'
const MEMBER = '/api/v1/projects/{project}/members/{userId}'

/**
 * Who is on this project, and in what role.
 *
 * Session-only — an API key can never read it — and editor or above, so a
 * viewer's copy of this query fails with a 403. That is a state the screen
 * shows rather than a bug it hides.
 */
export const membersQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.members(slug),
    queryFn: async (): Promise<MemberView[]> =>
      (await api.GET(MEMBERS, { params: { path: { project: slug } } })).data!,
  })

export const useMembers = (slug: string) => useQuery(membersQuery(slug))

/**
 * What is known about the role the signed-in person holds in this project.
 *
 * An object rather than a bare role, because "not an owner" and "we could not
 * find out" are different facts and only one of them may be said out loud. A
 * screen that collapses them tells an owner they are not one the moment the
 * project read fails.
 */
export interface MyRole {
  /** The role, once it is known — `undefined` while it is not. */
  role: Role | undefined
  isPending: boolean
  /** The project could not be read at all. */
  isError: boolean
  error: unknown
  /**
   * Whether to *offer* owner-only controls.
   *
   * True when the person is known to be an owner, and true when the role could
   * not be determined by a failure: the API is the authority on what is
   * allowed, and hiding an owner's own controls because a read 500'd is a
   * worse mistake than showing a button that answers with the server's refusal.
   * False while the answer is still on its way, which is not a denial — it is a
   * control that has not appeared yet.
   */
  canManage: boolean
  /** Asks again, for the retry on a screen that could not work it out. */
  refetch: () => void
}

/**
 * The role the signed-in person holds in this project.
 *
 * Read off the project: `ProjectView.role` is the caller's own membership,
 * written there so a client can decide what to offer without a second request.
 * The shell's loader has already read the project before any settings screen
 * renders, so this costs nothing on the wire — and it never touches the member
 * list, which a viewer may not read and which said nothing a viewer could use.
 *
 * `null` is what an API key gets, which holds scopes and no role; the dashboard
 * always has a session, so it is treated as "not known" rather than as a role.
 *
 * The API stays the authority — this decides what to offer, never what to
 * allow.
 */
export function useMyRole(slug: string): MyRole {
  const project = useQuery(projectQuery(slug))
  const role = project.data?.role ?? undefined
  return {
    role,
    isPending: project.isPending,
    isError: project.isError,
    error: project.error,
    // A project that could not be read at all leaves the controls up, so a
    // failed read never hides an owner's own buttons — which also means a
    // failed read shows a viewer the Keys link, and the API refuses them on
    // the way in. In practice the branch is near dead: the shell's loader
    // has already read the project by the time any settings screen renders,
    // so `isError` here can only be a refetch failing after a successful
    // load.
    canManage: role === 'owner' || project.isError,
    refetch: () => void project.refetch(),
  }
}

/**
 * Adds somebody who already has an account. The API refuses an unknown email
 * with a 422 on `email`, which is where the form puts it — an invitation flow
 * for people who have never signed up is not in v1.
 */
export function useAddMember(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: AddBody): Promise<MemberView> =>
      (await api.POST(MEMBERS, { params: { path: { project: slug } }, body })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.members(slug) }),
  })
}

/**
 * Removes a member by the `userId` the listing reports.
 *
 * The last owner cannot be removed, and the API says so with a 422 keyed to
 * `userId` — a field no screen has an input for. The caller shows that sentence
 * inside the confirmation it was pressed from.
 */
export function useRemoveMember(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (userId: string) => {
      await api.DELETE(MEMBER, { params: { path: { project: slug, userId } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.members(slug) }),
  })
}
