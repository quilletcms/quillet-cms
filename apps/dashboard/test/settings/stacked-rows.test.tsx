import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderRoute } from '../render'
import { fx, NOW } from '../msw/fixtures'
import { state } from '../msw/state'

/**
 * The settings tables below 640 px (dashboard redesign §3.6, §5.7): hidden
 * cells rather than a re-laid row, and the name cell carrying the values a
 * phone still needs on one muted line.
 */
async function tableOf(path: string, name: string) {
  await renderRoute(path)
  const table = await screen.findByRole('table', { name })
  expect(table.parentElement).toHaveClass('rounded-xl', 'border', 'bg-card')
  return table
}

/** A data row's name cell, its other cells, and the actions cell if it has one. */
function cellsOf(row: HTMLElement, withActions: boolean) {
  const cells = within(row).getAllByRole('cell')
  const [name, ...rest] = cells
  const hidden = withActions ? rest.slice(0, -1) : rest
  const actions = withActions ? rest.at(-1)! : null
  return { name, hidden, actions }
}

function expectStacked(name: HTMLElement, hidden: HTMLElement[]) {
  for (const cell of hidden) expect(cell).toHaveClass('hidden', 'sm:table-cell')
  const line = within(name).getByTestId('stacked')
  return line
}

describe('the settings tables on a phone', () => {
  it('Keys: the kind, scopes, environment and last use under the name, and a delivery key’s group', async () => {
    state.keys = [{ ...fx.keyView, env: 'staging', lastUsedAt: null }]
    const table = await tableOf('/p/acme/settings/keys', 'API keys')
    const [row] = within(table).getAllByRole('row').slice(1)
    const { name, hidden, actions } = cellsOf(row, true)
    const line = expectStacked(name, hidden)
    expect(line).toHaveClass('sm:hidden')
    const [kind, scopes, environment, group, lastUsed, created] = hidden
    for (const cell of [kind, scopes, environment]) {
      expect(line).toHaveTextContent(cell.textContent!)
    }
    // Mid-sentence, so in lower case: "never used" for the column's "Never".
    expect(line).toHaveTextContent(new RegExp(lastUsed.textContent!, 'i'))
    // The environment by the name the switcher gives it, not its key.
    expect(environment).toHaveTextContent(/^Staging$/)
    expect(line).toHaveTextContent('cli · content:read, content:write · Staging · never used')
    // Created is a wide window's alone, and so is a CLI key's group cell,
    // which only says that groups are not for it.
    expect(line).not.toHaveTextContent(created.textContent!)
    expect(line).not.toHaveTextContent(group.textContent!)
    expect(actions).not.toHaveClass('hidden')
  })

  it('Keys: a delivery key’s access group on the line under its name', async () => {
    state.keys = [{ ...fx.keyView, kind: 'delivery', env: 'main', group: 'web' }]
    const table = await tableOf('/p/acme/settings/keys', 'API keys')
    const [row] = within(table).getAllByRole('row').slice(1)
    const { name, hidden } = cellsOf(row, true)
    const line = expectStacked(name, hidden)
    expect(hidden[3]).toHaveTextContent(/^web$/)
    expect(line).toHaveTextContent(
      'delivery · content:read, content:write · Main · web · never used',
    )
  })

  it('Webhooks: the status and the last delivery under the name', async () => {
    const table = await tableOf('/p/acme/settings/webhooks', 'Webhooks')
    const [row] = within(table).getAllByRole('row').slice(1)
    const { name, hidden, actions } = cellsOf(row, true)
    const line = expectStacked(name, hidden)
    expect(line).toHaveClass('sm:hidden')
    const status = hidden[3]
    const lastDelivery = hidden[4]
    expect(line).toHaveTextContent(`${status.textContent!} · ${lastDelivery.textContent!}`)
    expect(actions).not.toHaveClass('hidden')
  })

  it('Members: the email and the role under the name', async () => {
    const table = await tableOf('/p/acme/settings/members', 'Members')
    const row = within(table).getByRole('row', { name: /Dana/ })
    const { name, hidden } = cellsOf(row, true)
    const line = expectStacked(name, hidden)
    const [role] = hidden
    expect(line).toHaveTextContent(`dana@example.com · ${role.textContent!}`)
    // The email stays on a wide window; only the role is the phone's.
    expect(within(line).getByText('· editor', { exact: false })).toHaveClass('sm:hidden')
  })

  it('Environments: the key and the website preview under the name', async () => {
    const table = await tableOf('/p/acme/settings/environments', 'Environments')
    const staging = within(table).getByRole('row', { name: /Staging/ })
    const { name, hidden } = cellsOf(staging, true)
    const line = expectStacked(name, hidden)
    const [preview] = hidden
    expect(line).toHaveTextContent(`staging · ${preview.textContent!}`)

    const main = within(table).getByRole('row', { name: /Main/ })
    const mainCells = cellsOf(main, true)
    expect(mainCells.hidden[0]).toHaveTextContent('Not set')
    expect(within(mainCells.name).getByTestId('stacked')).toHaveTextContent(
      'main · No website preview',
    )
  })
})

describe('the settings tables’ row actions', () => {
  it('draw no actions column on Environments for somebody who may not act', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    const table = await tableOf('/p/acme/settings/environments', 'Environments')
    expect(within(table).queryByText('Actions')).toBeNull()
    for (const row of within(table).getAllByRole('row')) {
      expect(row.children).toHaveLength(2)
    }
  })

  it('keep the destructive ones red on hover', async () => {
    state.keys = [{ ...fx.keyView, revokedAt: null, createdAt: NOW }]
    await renderRoute('/p/acme/settings/keys')
    const revoke = await screen.findByRole('button', { name: 'Revoke CI' })
    expect(revoke).toHaveClass('text-destructive', 'hover:text-destructive')
    expect(revoke).not.toHaveClass('hover:text-foreground')

    await renderRoute('/p/acme/settings/environments')
    const del = (await screen.findAllByRole('button', { name: 'Delete Staging' })).at(-1)!
    expect(del).toHaveClass('text-destructive', 'hover:text-destructive')
    expect(del).not.toHaveClass('hover:text-foreground')

    await renderRoute('/p/acme/settings/members')
    const remove = (await screen.findAllByRole('button', { name: 'Remove Dana' })).at(-1)!
    expect(remove).toHaveClass('text-destructive', 'hover:text-destructive')
    expect(remove).not.toHaveClass('hover:text-foreground')
  })
})
