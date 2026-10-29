import type { QueryClient } from '@tanstack/react-query'
import { qk } from './keys'
import type { components } from './schema'

type UserView = components['schemas']['UserView']
type MeView = components['schemas']['MeView']

/**
 * The two moments a signed-in identity changes, in one place.
 *
 * The cache is keyed by what was asked for — a project's slug, a document's key
 * and locale — and never by *who* asked. That is the right key for everything
 * except this: an entry fetched under one session is a perfectly good hit for
 * the next one in the same tab. So every path that ends a session or starts a
 * different one has to retire what the previous one fetched, and they have to
 * agree — the bug this replaces was three paths that each did a *part* of it.
 * Signing out cleared the cache; an expiring session took only `me`; signing in
 * replaced only `me`. A tab where user A's session expired and user B signed in
 * still held A's projects and documents, ready to render at B for as long as
 * B's own requests were in flight.
 */

/**
 * Forgets everything the session that just ended had fetched.
 *
 * `cancelQueries` first, and it is not a tidy-up: a request that A's session
 * started is still in flight, and when it lands react-query writes its answer
 * into the cache — *after* the clear, undoing it. Cancelling first means those
 * answers are discarded rather than stored.
 *
 * `clear()` rather than removing the keys that look sensitive. Every
 * authenticated key would have to be listed, and the list would have to be
 * updated by whoever adds the next screen — which is exactly the kind of thing
 * that is remembered once and then forgotten.
 */
export async function endSession(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries()
  queryClient.clear()
}

/**
 * Starts a session for `user`, keeping nothing from whoever was here before.
 *
 * The cache is cleared even when it is the same person signing back in: telling
 * the two cases apart means trusting the `me` entry that is about to be
 * replaced, and the cost of clearing is one refetch of data this session was
 * going to revalidate anyway.
 *
 * `setQueryData` rather than an invalidation: the `POST` answered with the very
 * user the `GET` would return, and a refetch here would race the navigation
 * that follows.
 *
 * `kind`, `via` and `hasPassword` are what the sign-in response does not carry
 * and `GET /auth/me` does — and all three are true by construction here,
 * because what just happened is a *person* starting a *session* by typing
 * their *password*. The dashboard holds no other kind of credential, and a
 * provider sign-in never passes through here, so this seed can never be wrong.
 */
export function beginSession(queryClient: QueryClient, user: UserView): void {
  queryClient.clear()
  queryClient.setQueryData(qk.me(), {
    kind: 'user',
    ...user,
    via: 'session',
    hasPassword: true,
  } satisfies MeView)
}
