import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dataTransfer } from '../builder/world'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'

const png2 = (name = 'two.png') => new File([fx.pngBytes2x2], name, { type: 'image/png' })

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

describe('the drag source (spec §6.5)', () => {
  it('fades a file tile between dragstart and dragend', async () => {
    await openMedia()
    const source = assetTile(state.assets[0].name)
    expect(source).not.toHaveClass('opacity-50')
    const data = dataTransfer()
    fireEvent.dragStart(source, { dataTransfer: data })
    expect(source).toHaveClass('opacity-50')
    fireEvent.dragEnd(source, { dataTransfer: data })
    expect(source).not.toHaveClass('opacity-50')
  })

  it('fades a folder tile between dragstart and dragend', async () => {
    await openMedia()
    const source = folderTile('Brand')
    expect(source).not.toHaveClass('opacity-50')
    const data = dataTransfer()
    fireEvent.dragStart(source, { dataTransfer: data })
    expect(source).toHaveClass('opacity-50')
    fireEvent.dragEnd(source, { dataTransfer: data })
    expect(source).not.toHaveClass('opacity-50')
  })
})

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

  it('takes a file back to the root through the All files crumb', async () => {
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

describe('dragging a folder', () => {
  it('re-parents it', async () => {
    // A second folder at the root, so there are two tiles to drag between.
    state.folders.push(fx.folderView({ name: 'Screenshots' }))
    await openMedia()
    dragOnto(folderTile('Screenshots'), folderTile('Brand'))
    await waitFor(() => expect(folderNamed('Screenshots').parentId).toBe(folderNamed('Brand').id))
  })

  it('asks nothing when a folder is dropped on itself', async () => {
    await openMedia()
    const patches = countPatches()
    dragOnto(folderTile('Brand'), folderTile('Brand'))
    await settle()
    expect(patches.folders).toBe(0)
    // Prevented, not reported (spec §7.1): no target lit up, so nothing to say.
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("says the API's own words when the name is already taken there", async () => {
    // A second `Logos` at the root. `Brand` already holds one, so moving this
    // one in collides on a rule only the database knows (spec §7.3).
    state.folders.push(fx.folderView({ name: 'Logos' }))
    await openMedia()
    const rootLogos = screen
      .getAllByRole('button', { name: 'Logos' })
      .map((button) => button.closest('[data-testid="folder-tile"]')!)[0]
    dragOnto(rootLogos, folderTile('Brand'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A folder of that name is already here.',
    )
  })

  it('clears the refusal once the next move works', async () => {
    state.folders.push(fx.folderView({ name: 'Logos' }))
    await openMedia()
    const rootLogos = screen
      .getAllByRole('button', { name: 'Logos' })
      .map((button) => button.closest('[data-testid="folder-tile"]')!)[0]
    dragOnto(rootLogos, folderTile('Brand'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('dropping on a breadcrumb', () => {
  it('takes a folder back to the root', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    // Inside Brand: its Logos tile, and All files as the only crumb button.
    dragOnto(folderTile('Logos'), screen.getByRole('button', { name: 'All files' }))
    await waitFor(() => expect(folderNamed('Logos').parentId).toBeNull())
  })

  it('opens the upload dialog pointing at the crumb', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    const crumb = screen.getByRole('button', { name: 'All files' })
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    crumb.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        dataTransfer: transfer,
      }),
    )
    await screen.findByRole('dialog', { name: 'Upload files' })
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('does not offer the crumb you are already standing on', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    // `Brand` is `aria-current="page"` here, a span rather than a button, so
    // there is nothing to drop on — dropping a thing where it already is has
    // nothing to do.
    expect(screen.queryByRole('button', { name: 'Brand' })).toBeNull()
  })
})
