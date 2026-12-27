import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx, type AccessLimitView } from '../msw/fixtures'
import { server } from '../msw/server'
import { state, type Role } from '../msw/state'
import { copy } from '@/lib/copy'

const ACCESS = '/p/acme/settings/access'

/** Every body sent to `PUT …/access/limits`, in order, read off the wire. */
function recordLimitBodies(): unknown[] {
  const bodies: unknown[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method === 'PUT' && new URL(request.url).pathname.endsWith('/access/limits')) {
      void request
        .clone()
        .json()
        .then((body) => bodies.push(body))
    }
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return bodies
}

interface Arrangement {
  role: Role
  groups?: string[]
  limits?: (Partial<AccessLimitView> & Pick<AccessLimitView, 'path'>)[]
}

async function renderAccess({ role, groups = [], limits = [] }: Arrangement) {
  state.role = role
  state.access = {
    groups: groups.map((name) => fx.accessGroup(name)),
    limits: limits.map((limit) => fx.accessLimit(limit)),
  }
  const bodies = recordLimitBodies()
  const rendered = await renderRoute(ACCESS)
  // The section headings are drawn once the read has answered, empty or not.
  await screen.findByRole('heading', { name: copy.access.groupsHeading })
  return { ...rendered, bodies }
}

describe('/settings/access', () => {
  it('limits a folder to the ticked groups', async () => {
    const { bodies } = await renderAccess({ role: 'owner', groups: ['web', 'backend'] })
    await userEvent.click(screen.getByRole('button', { name: 'Limit a folder' }))
    await userEvent.type(screen.getByLabelText('Folder'), 'email')
    await userEvent.click(screen.getByRole('radio', { name: 'Limited to groups' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'backend' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        kind: 'folder',
        path: 'email/',
        access: 'limited',
        groups: ['backend'],
      }),
    )
    // And the limit is what the table then lists.
    const limits = await screen.findByRole('table', { name: 'Limited content' })
    expect(await within(limits).findByRole('row', { name: /email\// })).toHaveTextContent('backend')
  })

  it('warns that a limit with no group shuts every key out, and still saves it', async () => {
    const { bodies } = await renderAccess({
      role: 'owner',
      groups: ['web'],
      limits: [{ kind: 'folder', path: 'email/', groups: ['web'] }],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Change email/' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'web' }))
    expect(screen.getByText(copy.access.noneTicked)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        kind: 'folder',
        path: 'email/',
        access: 'limited',
        groups: [],
      }),
    )
  })

  it('sends no groups when content is made public', async () => {
    const { bodies } = await renderAccess({
      role: 'owner',
      groups: ['web'],
      limits: [{ kind: 'folder', path: 'email/', groups: ['web'] }],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Change email/' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('radio', { name: 'Limited to groups' })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Public' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({ kind: 'folder', path: 'email/', access: 'public' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText(copy.access.noLimitsTitle)).toBeInTheDocument()
  })

  it('puts the API’s refusal of a folder under the Folder field', async () => {
    await renderAccess({
      role: 'owner',
      groups: ['web'],
      limits: [{ kind: 'folder', path: 'email/', groups: ['web'] }],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Limit a folder' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Folder'), 'email/welcome/')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Folder')).toHaveAccessibleDescription(
        /"email\/" is already limited\. Limits cannot be nested; change that one instead\./,
      ),
    )
  })

  it('creates a group and lists it', async () => {
    await renderAccess({ role: 'owner' })
    expect(screen.getByText(copy.access.noGroupsTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.access.noGroupsDescription)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'New group' }))
    await userEvent.type(within(screen.getByRole('dialog')).getByLabelText('Name'), 'web')
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }))

    const groups = await screen.findByRole('table', { name: 'Access groups' })
    expect(await within(groups).findByRole('row', { name: /web/ })).toBeInTheDocument()
    expect(state.access.groups.map((group) => group.name)).toEqual(['web'])
  })

  it('renames a group, and the key in it follows', async () => {
    state.keys = [{ ...fx.keyView, name: 'Website', kind: 'delivery', env: 'main', group: 'web' }]
    await renderAccess({ role: 'owner', groups: ['web'] })
    const groups = screen.getByRole('table', { name: 'Access groups' })
    // An owner sees which live keys are in each group.
    expect(await within(groups).findByText('Website')).toBeInTheDocument()

    await userEvent.click(within(groups).getByRole('button', { name: 'Rename web' }))
    const name = within(screen.getByRole('dialog')).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'site')
    await userEvent.click(screen.getByRole('button', { name: 'Rename group' }))

    expect(await within(groups).findByRole('row', { name: /site/ })).toBeInTheDocument()
    expect(state.keys[0].group).toBe('site')
  })

  it('shows why a group cannot be deleted', async () => {
    await renderAccess({
      role: 'owner',
      groups: ['web'],
      limits: [{ kind: 'lake', path: 'checkout-errors', groups: ['web'] }],
    })
    const groups = screen.getByRole('table', { name: 'Access groups' })
    await userEvent.click(within(groups).getByRole('button', { name: 'Delete web' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }))

    // The API's own sentence, where the button that failed is.
    expect(
      await within(dialog).findByText('Move its keys and its limits to another group first.'),
    ).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(within(groups).getByRole('row', { name: /web/ })).toBeInTheDocument()
    expect(state.access.groups).toHaveLength(1)
  })

  it('offers a viewer no way to change anything', async () => {
    await renderAccess({
      role: 'viewer',
      groups: ['web'],
      limits: [{ kind: 'folder', path: 'email/', groups: ['web'] }],
    })
    expect(screen.getByText(copy.access.ownerOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New group' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Limit a folder' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change email/' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Rename web' })).toBeNull()
    // The state itself is still on screen.
    const limits = screen.getByRole('table', { name: 'Limited content' })
    expect(within(limits).getByRole('row', { name: /email\// })).toHaveTextContent('web')
  })

  it('is offered to every role, after Keys', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings/members')
    const sections = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(sections).getByRole('link', { name: 'Access' })).toBeInTheDocument()
  })
})
