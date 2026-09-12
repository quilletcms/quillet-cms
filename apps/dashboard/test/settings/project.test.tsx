import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** How many times the API was asked to change the project. */
function patches() {
  return state.projects.map((project) => project.name).join()
}

describe('/settings (the project itself)', () => {
  // The role rides on the project, and a session's role is never `null` — so
  // a project that answers with none has broken the contract. That has to be
  // visible: a skeleton that never resolves is indistinguishable from a slow
  // request, and has no way out.
  it('says so when the project names no role, rather than loading for ever', async () => {
    server.use(
      http.get('/api/v1/projects/:project', () => HttpResponse.json({ ...fx.project, role: null })),
    )
    await renderRoute('/p/acme/settings')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not work out your role on this project.',
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading the project settings' })).toBeNull()
  })

  it('saves a name change and the shell says so straight away', async () => {
    await renderRoute('/p/acme/settings')
    const name = await screen.findByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Acme Corp')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].name).toBe('Acme Corp')
    // The sidebar reads the project from the shell's loader, so a rename that
    // only reached the query cache would leave the old name on screen.
    const sidebar = screen.getByRole('complementary', { name: 'Project' })
    await waitFor(() => expect(within(sidebar).getByText('Acme Corp')).toBeInTheDocument())
  })

  it('refuses to drop the locale that is still the default, under Locales', async () => {
    await renderRoute('/p/acme/settings')
    const locales = await screen.findByLabelText('Locales')
    await userEvent.clear(locales)
    await userEvent.type(locales, 'de-DE')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The API's own sentence, said before the round trip that would say it.
    await waitFor(() =>
      expect(screen.getByLabelText('Locales')).toHaveAccessibleDescription(
        /Keep en-US: it is the project's default locale\. Change the default locale first\./,
      ),
    )
    expect(patches()).toBe('Acme')
    expect(state.projects[0].locales).toEqual(['en-US', 'de-DE'])
  })

  it('refuses a default locale the project does not have, under Default locale', async () => {
    await renderRoute('/p/acme/settings')
    const defaultLocale = await screen.findByLabelText('Default locale')
    await userEvent.clear(defaultLocale)
    await userEvent.type(defaultLocale, 'fr-FR')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The other half of the same rule: moving the default is a mistake about
    // the default, so the message goes where the person was typing.
    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).toHaveAccessibleDescription(
        /Choose one of the project locales as the default\./,
      ),
    )
    expect(state.projects[0].defaultLocale).toBe('en-US')
  })

  it('says the role could not be worked out, rather than that you are not an owner', async () => {
    // The caller's role arrives on the project itself, which the shell reads
    // before any page under it renders — so a project that cannot be read is
    // the route's failure, said by the route, and never a verdict about the
    // person reading it.
    server.use(
      http.get('/api/v1/projects/:project', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The project store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/p/acme/settings')

    expect(await screen.findByRole('alert')).toHaveTextContent('The project store is unreachable.')
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    expect(screen.queryByText('Only an owner can change this')).toBeNull()
  })

  it('never asks for the member list to find out who is reading', async () => {
    const requests: string[] = []
    const record = ({ request }: { request: Request }) =>
      requests.push(new URL(request.url).pathname)
    server.events.on('request:start', record)
    try {
      await renderRoute('/p/acme/settings')
      await screen.findByLabelText('Name')
      expect(requests.some((path) => path.endsWith('/members'))).toBe(false)
    } finally {
      server.events.removeListener('request:start', record)
    }
  })

  it('shows nothing to change to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    expect(
      await screen.findByRole('heading', { name: 'Only an owner can change this' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Name')).toBeNull()
  })
})
