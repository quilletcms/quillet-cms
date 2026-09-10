import { describe, expect, it } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { copy } from '@/lib/copy'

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
    expect(await screen.findByRole('heading', { name: 'Quillet' })).toBeInTheDocument()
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
    await userEvent.click(screen.getByRole('button', { name: copy.signOut }))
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
