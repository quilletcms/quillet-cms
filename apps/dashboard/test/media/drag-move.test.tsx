import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { dataTransfer } from '../builder/world'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const ASSET_TYPE = 'application/x-quillet-asset'

async function openMedia() {
  const utils = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return utils
}

/** The folder called this, from the seeded world. */
const folderNamed = (name: string) => state.folders.find((folder) => folder.name === name)!

/** A folder's card — the wrapper that carries the drop handlers, not its button. */
const folderTile = (name: string) =>
  screen.getByRole('button', { name }).closest('[data-testid="folder-tile"]')!

/** A file's card. The tile's accessible name is the file's name plus its meta. */
const assetTile = (name: string) => screen.getByRole('button', { name: new RegExp(name) })

/** Pick a card up, drag it over a target, and let go. Answers the transfer. */
function dragOnto(source: Element, target: Element) {
  const data = dataTransfer()
  fireEvent.dragStart(source, { dataTransfer: data })
  fireEvent.dragEnter(target, { dataTransfer: data })
  fireEvent.dragOver(target, { dataTransfer: data })
  fireEvent.drop(target, { dataTransfer: data })
  fireEvent.dragEnd(source, { dataTransfer: data })
  return data
}

/**
 * How many PATCHes the double has been sent, by kind.
 *
 * Counted off the request rather than off `state`, because what several of
 * these tests pin is that *nothing was asked* — and a request that changes
 * nothing leaves `state` looking exactly like a request that was never made.
 */
function countPatches(): { assets: number; folders: number } {
  const seen = { assets: 0, folders: 0 }
  server.events.on('request:start', ({ request }) => {
    if (request.method !== 'PATCH') return
    const { pathname } = new URL(request.url)
    if (/\/assets\/[^/]+$/.test(pathname)) seen.assets += 1
    if (/\/folders\/[^/]+$/.test(pathname)) seen.folders += 1
  })
  return seen
}

// The listeners above are per-test and msw keeps them across one, so a later
// test would otherwise be counting into an object nobody reads.
afterEach(() => server.events.removeAllListeners())

/** Long enough for a request this test says must not exist to have been made. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('dragging a file into a folder', () => {
  it('files it there', async () => {
    await openMedia()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await waitFor(() => expect(state.assets[0].folderId).toBe(folderNamed('Brand').id))
  })

  it('carries the asset id, and nothing a browser would take for a file drag', async () => {
    await openMedia()
    const data = dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    expect(data.getData(ASSET_TYPE)).toBe(state.assets[0].id)
    expect([...data.types]).not.toContain('Files')
  })

  it('asks nothing when the file is already in that folder', async () => {
    state.assets[0].folderId = folderNamed('Brand').id
    await openMedia()
    const patches = countPatches()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await settle()
    expect(patches.assets).toBe(0)
  })

  // Needs Task 11's breadcrumb drop targets — the "All files" crumb takes no
  // drop yet. Left in and skipped rather than deleted, per the brief.
  it.skip('takes a file back to the root through the All files crumb', async () => {
    state.assets[0].folderId = folderNamed('Brand').id
    await openMedia()
    dragOnto(assetTile(state.assets[0].name), screen.getByRole('button', { name: 'All files' }))
    await waitFor(() => expect(state.assets[0].folderId).toBeNull())
  })

  it('leaves a file alone when it is dropped on nothing in particular', async () => {
    await openMedia()
    const patches = countPatches()
    const grid = screen.getByRole('list', { name: 'Files' })
    dragOnto(assetTile(state.assets[0].name), grid)
    await settle()
    expect(patches.assets).toBe(0)
  })
})
