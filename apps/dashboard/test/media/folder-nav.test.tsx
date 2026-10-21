import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dataTransfer } from '../builder/world'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

/** A folder's row in the shell's left panel. */
const row = (name: string) => screen.getByRole('treeitem', { name })

const folderNamed = (name: string) => state.folders.find((folder) => folder.name === name)!

async function openMedia() {
  const view = await renderRoute('/p/acme/media')
  await screen.findByRole('treeitem', { name: 'Brand' })
  return view
}

/** Pick a row up, drag it over a target, and let go. */
function dragOnto(source: Element, target: Element) {
  const data = dataTransfer()
  fireEvent.dragStart(source, { dataTransfer: data })
  fireEvent.dragEnter(target, { dataTransfer: data })
  fireEvent.dragOver(target, { dataTransfer: data })
  fireEvent.drop(target, { dataTransfer: data })
  fireEvent.dragEnd(source, { dataTransfer: data })
}

function countFolderPatches(): { n: number } {
  const seen = { n: 0 }
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'PATCH' && /\/folders\/[^/]+$/.test(new URL(request.url).pathname)) {
      seen.n += 1
    }
  })
  return seen
}

afterEach(() => server.events.removeAllListeners())

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('the folder panel', () => {
  it('draws the project’s structure, nested, with the root first', async () => {
    await openMedia()
    const tree = screen.getByRole('tree', { name: 'Folders' })
    // Brand is folded, so its Logos is not drawn until it is opened — the
    // structure is there to be unfolded, not dumped flat.
    expect(
      within(tree)
        .getAllByRole('treeitem')
        .map((r) => r.getAttribute('aria-label')),
    ).toEqual(['All files', 'Brand'])
    fireEvent.keyDown(row('Brand'), { key: 'ArrowRight' })
    expect(row('Logos')).toHaveAttribute('aria-level', '3')
  })

  it('calls the root row All files, not No folder', async () => {
    await openMedia()
    // The dialogs' tree says "No folder" for the same row, and means something
    // different by it: there it is *this file is in no folder*, here it is
    // *show me everything*. `folder-select.tsx` carries the same warning.
    expect(row('All files')).toBeInTheDocument()
    expect(screen.queryByRole('treeitem', { name: 'No folder' })).toBeNull()
  })

  it('marks where you are, and moves the mark when you navigate', async () => {
    await openMedia()
    expect(row('All files')).toHaveAttribute('aria-current', 'page')

    await userEvent.click(row('Brand'))
    expect(row('Brand')).toHaveAttribute('aria-current', 'page')
    expect(row('All files')).not.toHaveAttribute('aria-current')
  })

  it('navigates from the keyboard as well as the pointer', async () => {
    await openMedia()
    row('Brand').focus()
    await userEvent.keyboard('{Enter}')
    expect(row('Brand')).toHaveAttribute('aria-current', 'page')
  })

  it('is one tab stop for the whole tree', async () => {
    await openMedia()
    const rows = within(screen.getByRole('tree', { name: 'Folders' })).getAllByRole('treeitem')
    expect(rows.filter((r) => r.getAttribute('tabindex') === '0')).toHaveLength(1)
  })

  it('files a dragged asset into any folder, without navigating to it first', async () => {
    await openMedia()
    const asset = screen.getByRole('button', { name: new RegExp(state.assets[0].name) })
    dragOnto(asset, row('Brand'))
    await waitFor(() => expect(state.assets[0].folderId).toBe(folderNamed('Brand').id))
  })

  it('re-parents a folder dragged onto another', async () => {
    state.folders.push(fx.folderView({ name: 'Screenshots' }))
    await openMedia()
    dragOnto(row('Screenshots'), row('Brand'))
    await waitFor(() => expect(folderNamed('Screenshots').parentId).toBe(folderNamed('Brand').id))
  })

  it('takes something back out of a folder by dropping it on All files', async () => {
    state.assets[0].folderId = folderNamed('Brand').id
    await openMedia()
    const asset = screen.getByRole('button', { name: new RegExp(state.assets[0].name) })
    dragOnto(asset, row('All files'))
    await waitFor(() => expect(state.assets[0].folderId).toBeNull())
  })

  it('refuses a folder dropped on itself in silence, asking nothing', async () => {
    await openMedia()
    const patches = countFolderPatches()
    dragOnto(row('Brand'), row('Brand'))
    await settle()
    // Prevented, never reported (spec §7.1): the row never lights up, so
    // there is nothing to explain.
    expect(patches.n).toBe(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers rename, move and delete on a folder, and none on the root', async () => {
    await openMedia()
    expect(
      within(row('Brand')).getByRole('button', { name: 'Actions for Brand' }),
    ).toBeInTheDocument()
    // "All files" is not a folder: nothing to rename, move or destroy.
    expect(within(row('All files')).queryByRole('button', { name: /^Actions for/ })).toBeNull()
  })

  it('offers New folder beside the folders it makes', async () => {
    await openMedia()
    expect(screen.getByRole('button', { name: 'New folder' })).toBeInTheDocument()
  })
})
