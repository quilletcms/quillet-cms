import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { useMe } from './auth'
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
 * The role the signed-in person holds in this project.
 *
 * The API never says. Every response is written for the caller it already
 * authorised, so there is no `role` on the session and none on the project —
 * which leaves the members list, where the caller is one of the rows. Reading
 * it back is the only honest answer available to the client.
 *
 * `undefined` while it is unknown, and `undefined` for a viewer, whose own
 * request for the list is refused. Both mean the same thing to a caller:
 * nothing here has been shown to be permitted, so nothing owner-only is drawn.
 * The API stays the authority — this decides what to offer, never what to
 * allow.
 */
export function useMyRole(slug: string): Role | undefined {
  const me = useMe()
  const members = useMembers(slug)
  const id = me.data?.id
  if (id === undefined) return undefined
  return members.data?.find((member) => member.userId === id)?.role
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
