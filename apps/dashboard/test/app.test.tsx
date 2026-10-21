import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute, renderWithProviders } from './render'
import { server } from './msw/server'
import { qk } from '@/api/keys'
import { copy } from '@/lib/copy'
import { cn } from '@/lib/utils'

describe('scaffold', () => {
  it('renders a heading through the providers', () => {
    renderWithProviders(<h1>Quillet</h1>)
    expect(screen.getByRole('heading', { name: 'Quillet' })).toBeInTheDocument()
  })

  it('merges tailwind classes with the last one winning', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4')
  })
})

describe('signing out', () => {
  it('says what the server said when signing out fails', async () => {
    server.use(
      http.post('/api/v1/auth/logout', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The session store is unreachable.' },
          { status: 503 },
        ),
      ),
    )
    await renderRoute('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.signOut }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The session store is unreachable.')
  })

  it('clears the cache even when signing out failed', async () => {
    // The cookie may be gone regardless; the next person at this browser must
    // not see the last one's projects.
    const { queryClient } = await renderRoute('/')
    await screen.findByRole('link', { name: 'Acme' })
    expect(queryClient.getQueryData(qk.projects())).toBeDefined()
    server.use(
      http.post('/api/v1/auth/logout', () =>
        HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 }),
      ),
    )
    // The contract is the call: the cache is cleared on settle, whatever the
    // answer was. Whether the projects entry is *still* absent a moment later
    // depends on nothing re-rendering the page, which is not the fact under
    // test.
    const clear = vi.spyOn(queryClient, 'clear')
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.signOut }))
    await screen.findByRole('alert')
    expect(clear).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(queryClient.getQueryData(qk.projects())).toBeUndefined())
  })
})
