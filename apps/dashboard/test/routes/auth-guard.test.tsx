import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { api } from '@/api/client'
import { qk } from '@/api/keys'
import { copy } from '@/lib/copy'

afterEach(() => vi.useRealTimers())

describe('the session guard', () => {
  it('sends a signed-out visitor to the sign-in page', async () => {
    state.me = null
    const { router } = await renderRoute('/')
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ redirect: '/' })
    expect(screen.getByRole('button', { name: copy.signIn })).toBeInTheDocument()
  })

  it('keeps the whole location, search string and all', async () => {
    state.me = null
    const { router } = await renderRoute('/?tab=drafts')
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ redirect: '/?tab=drafts' })
  })

  it('lets a signed-in person through', async () => {
    const { router } = await renderRoute('/')
    expect(router.state.location.pathname).toBe('/')
    expect(await screen.findByRole('link', { name: /Acme/ })).toBeInTheDocument()
  })

  // A 401 means "sign in". Anything else means something is broken, and
  // answering it with a login form would hide the failure and lose the page.
  it('shows a server failure instead of pretending the session expired', async () => {
    server.use(
      http.get('/api/v1/auth/me', () =>
        HttpResponse.json(
          { error: 'server_error', message: 'The session store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    const { router } = await renderRoute('/')
    expect(router.state.location.pathname).toBe('/')
    expect(await screen.findByRole('alert')).toHaveTextContent('The session store is unreachable.')
  })

  it('signs out, and the guard catches the next visit', async () => {
    state.me = { ...fx.user }
    const { router } = await renderRoute('/')
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(state.me).toBeNull()

    await act(() => router.navigate({ to: '/' }))
    expect(router.state.location.pathname).toBe('/login')
  })

  // `?redirect=` is written by whoever wrote the link. Following it to another
  // origin would make our own sign-in page the last hop of a phishing chain.
  it('refuses to be redirected off-site after signing in', async () => {
    state.me = null
    const { router } = await renderRoute('/login?redirect=https%3A%2F%2Fevil.example%2Fsteal')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: copy.signIn }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(router.state.location.href).toBe('/')
  })

  it('refuses a protocol-relative redirect too', async () => {
    state.me = null
    const { router } = await renderRoute('/login?redirect=%2F%2Fevil.example%2Fsteal')
    await userEvent.type(screen.getByLabelText('Email'), 'igor@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: copy.signIn }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })
})

describe('a session that ends while the tab is open', () => {
  // The cached session is trusted for `meQuery`'s `staleTime` and no longer.
  // `ensureQueryData` would have made the check run once per tab: a session
  // revoked an hour ago would still walk through every navigation after it.
  it('re-checks the session once the cached answer goes stale', async () => {
    // Counted rather than inferred from where the person ends up: the page
    // behind the guard makes requests of its own now, so "the session was not
    // re-checked" has to be asserted about the session request itself.
    let sessionChecks = 0
    const count = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === '/api/v1/auth/me') sessionChecks += 1
    }
    server.events.on('request:start', count)

    try {
      const { router } = await renderRoute('/')
      expect(router.state.location.pathname).toBe('/')
      const checked = sessionChecks

      // Within the minute the cached answer still stands — no request, no bounce.
      await act(() => router.navigate({ to: '/register' }))
      await act(() => router.navigate({ to: '/' }))
      expect(router.state.location.pathname).toBe('/')
      expect(sessionChecks).toBe(checked)

      // Past it, the guard asks the server again and gets the truth. Only `Date`
      // is faked: `waitFor` and friends still need real timers.
      await act(() => router.navigate({ to: '/register' }))
      state.me = null
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 61_000)
      await act(() => router.navigate({ to: '/' }))
      expect(sessionChecks).toBe(checked + 1)
      expect(router.state.location.pathname).toBe('/login')
      // The destination, not the page being left: the guard owns this redirect.
      expect(router.state.location.search).toEqual({ redirect: '/' })
    } finally {
      server.events.removeListener('request:start', count)
    }
  })

  // The guard only sees the session request it makes itself. Any other query
  // can be the one that discovers the session ended, and on its own it would
  // render an error panel at somebody who simply needs to sign in again.
  it('sends the person to sign in when any other query answers 401', async () => {
    const { router, queryClient } = await renderRoute('/')
    expect(queryClient.getQueryData(qk.me())).toBeDefined()

    state.me = null
    await act(async () => {
      await expect(api.GET('/api/v1/projects')).rejects.toThrow('Sign in to continue.')
    })

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toEqual({ redirect: '/' })
    // The stale session is dropped too, or the sign-in page would still be
    // holding the identity of somebody who is no longer signed in.
    expect(queryClient.getQueryData(qk.me())).toBeUndefined()
  })

  // Otherwise the second 401 overwrites `?redirect=` with `/login` itself, and
  // signing in returns the person to the sign-in page.
  it('does not redirect again once it is already on the sign-in page', async () => {
    const { router } = await renderRoute('/')
    state.me = null
    await act(async () => {
      await expect(api.GET('/api/v1/projects')).rejects.toThrow()
    })
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))

    await act(async () => {
      await expect(api.GET('/api/v1/projects')).rejects.toThrow()
    })
    expect(router.state.location.search).toEqual({ redirect: '/' })
  })
})
