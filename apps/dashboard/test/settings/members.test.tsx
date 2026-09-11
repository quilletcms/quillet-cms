import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/** The API's own sentence, straight from the handler that refuses it. */
const LAST_OWNER = 'A project must keep at least one owner. Add another owner first.'

async function openAddMember() {
  await userEvent.click(await screen.findByRole('button', { name: 'Add member' }))
  return screen.getByRole('dialog')
}

describe('/settings/members', () => {
  it('adds somebody by the email they signed up with', async () => {
    // The fixtures start this project with Igor and Dana; Dana is removed here
    // so that adding her back is a change with somewhere to land.
    state.members = [{ ...fx.member }]
    await renderRoute('/p/acme/settings/members')
    const dialog = await openAddMember()

    await userEvent.type(within(dialog).getByLabelText('Email'), 'dana@example.com')
    await userEvent.selectOptions(within(dialog).getByLabelText('Role'), 'editor')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add member' }))

    expect(await screen.findByText('dana@example.com')).toBeInTheDocument()
    expect(state.members.map((member) => member.role)).toEqual(['owner', 'editor'])
  })

  it('puts an email nobody has an account for under the Email field', async () => {
    await renderRoute('/p/acme/settings/members')
    const dialog = await openAddMember()

    await userEvent.type(within(dialog).getByLabelText('Email'), 'nobody@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add member' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Email')).toHaveAccessibleDescription(
        /Nobody with that email has an account here yet\./,
      ),
    )
  })

  it('removes a member after confirming who they are', async () => {
    await renderRoute('/p/acme/settings/members')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Dana' }))

    // Named by both, because two people can share a name and nobody shares an
    // address (spec §9.2).
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Dana')
    expect(dialog).toHaveTextContent('dana@example.com')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove member' }))
    await waitFor(() => expect(screen.queryByText('dana@example.com')).toBeNull())
    expect(state.members.map((member) => member.userId)).toEqual(['u1'])
  })

  it('answers a refused removal of the last owner inside the confirmation', async () => {
    await renderRoute('/p/acme/settings/members')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Igor' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove member' }))

    // The 422 is keyed to `userId`, which has no input anywhere on this screen —
    // so the message surfaces whole, where the button that failed is.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(LAST_OWNER)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(state.members).toHaveLength(2)
  })

  it('explains a refused listing instead of raising an alarm about it', async () => {
    server.use(
      http.get('/api/v1/projects/:project/members', () =>
        HttpResponse.json(
          { error: 'forbidden', message: 'This needs the editor role.' },
          { status: 403 },
        ),
      ),
    )
    await renderRoute('/p/acme/settings/members')

    expect(
      await screen.findByRole('heading', { name: "You can't see the member list" }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('You need the editor role to see who is on this project.'),
    ).toBeInTheDocument()
    // Not a failure, so no alert — and no Try again, which is precisely what
    // would not help.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: copy.tryAgain })).toBeNull()
  })

  it('reads the role off the project rather than the member list', async () => {
    state.role = 'viewer'
    const requests: string[] = []
    const record = ({ request }: { request: Request }) =>
      requests.push(new URL(request.url).pathname)
    server.events.on('request:start', record)
    try {
      await renderRoute(`/p/${fx.project.slug}/settings/members`)
      expect(
        await screen.findByText('You need the editor role to see who is on this project.'),
      ).toBeInTheDocument()
      // The project already said what this person is, so the listing the API
      // would refuse is never asked for — the 403 branch is a backstop, not
      // the way this screen finds out.
      expect(requests.some((path) => path.endsWith('/members'))).toBe(false)
      expect(screen.queryByRole('button', { name: copy.tryAgain })).toBeNull()
    } finally {
      server.events.removeListener('request:start', record)
    }
  })

  it('offers nothing to change to somebody who is not an owner', async () => {
    state.me = { id: fx.editor.userId, email: fx.editor.email, name: fx.editor.name }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/members')

    // The list is theirs to read — editors may — but nothing on it acts.
    expect(await screen.findByText('dana@example.com')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull()
  })
})
