import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from './render'
import { server } from './msw/server'
import { fx } from './msw/fixtures'
import { qk } from '@/api/keys'

/**
 * One session's data must never be visible to the next one in the same tab.
 *
 * The cache is keyed by what was asked for — a project slug, a document key —
 * and never by *who* asked, so an entry fetched under one session is a perfectly
 * good hit for the next. Signing out cleared everything, but that is the one
 * path where the person said what they wanted: an expiring session took only
 * `me` with it, and signing in replaced only `me`. Everything else that the
 * previous person's session had fetched stayed exactly where it was, ready to
 * be rendered at whoever arrived next while their own requests were still in
 * flight.
 */
describe('a session ending', () => {
  it('drops the data it fetched, not just the identity', async () => {
    const { queryClient } = await renderRoute('/')
    await screen.findByRole('button', { name: /sign out/i })
    expect(queryClient.getQueryData(qk.projects())).toBeDefined()

    // Any request at all can be the one that discovers the session is over.
    server.use(
      http.get('/api/v1/auth/me', () =>
        HttpResponse.json({ error: 'unauthorized', message: 'No session.' }, { status: 401 }),
      ),
      http.get('/api/v1/projects', () =>
        HttpResponse.json({ error: 'unauthorized', message: 'No session.' }, { status: 401 }),
      ),
    )
    await queryClient.refetchQueries({ queryKey: qk.projects() })

    await waitFor(() => {
      expect(queryClient.getQueryData(qk.me())).toBeUndefined()
      // The half that was left behind: the previous session's projects.
      expect(queryClient.getQueryData(qk.projects())).toBeUndefined()
    })
  })
})

describe('a different person signing in', () => {
  it('does not inherit the cache the last one left in the tab', async () => {
    const { queryClient } = await renderRoute('/')
    await screen.findByRole('button', { name: /sign out/i })
    expect(queryClient.getQueryData(qk.projects())).toBeDefined()

    // The session ends and the sign-in page is reached, but the cache from
    // before is still sitting there while it happens.
    server.use(
      http.get('/api/v1/auth/me', () =>
        HttpResponse.json({ error: 'unauthorized', message: 'No session.' }, { status: 401 }),
      ),
      http.post('/api/v1/auth/login', () =>
        HttpResponse.json({ ...fx.user, id: 'u2', email: 'someone@else.example' }),
      ),
    )
    queryClient.setQueryData(qk.projects(), [{ id: 'p-from-user-a', slug: 'user-a-secret' }])

    const { queryClient: after } = await renderRoute('/login')
    after.setQueryData(qk.projects(), [{ id: 'p-from-user-a', slug: 'user-a-secret' }])
    await userEvent.type(await screen.findByLabelText(/email/i), 'someone@else.example')
    await userEvent.type(await screen.findByLabelText(/password/i), 'a password')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => expect(after.getQueryData(qk.me())).toMatchObject({ id: 'u2' }))
    // Signing in seeds `me` and must retire everything the previous identity
    // put in the cache alongside it.
    expect(after.getQueryData(qk.projects())).not.toEqual([
      { id: 'p-from-user-a', slug: 'user-a-secret' },
    ])
  })
})
