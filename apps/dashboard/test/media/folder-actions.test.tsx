import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { state } from '../msw/state'

async function openMedia() {
  const view = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return view
}

const menuFor = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` })

/** Open a folder's menu and choose one of its items. */
async function choose(folder: string, item: string) {
  await userEvent.click(menuFor(folder))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('the folder row’s menu', () => {
  it('offers rename, move and delete', async () => {
    await openMedia()
    await userEvent.click(menuFor('Brand'))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Move to…' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })

  it('renames a folder', async () => {
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Branding')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(state.folders.some((folder) => folder.name === 'Branding')).toBe(true),
    )
    expect(await screen.findByRole('treeitem', { name: 'Branding' })).toBeInTheDocument()
  })

  it('does not remember a cancelled rename when reopened', async () => {
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Brandingg')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await choose('Brand', 'Rename')
    expect(await screen.findByLabelText('Name')).toHaveValue('Brand')
  })

  it('does not show a stale refusal when the rename dialog reopens', async () => {
    // A sibling of `Brand`, so renaming onto it collides.
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Archive')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('A folder of that name is already here.')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await choose('Brand', 'Rename')
    await screen.findByLabelText('Name')
    expect(screen.queryByText('A folder of that name is already here.')).toBeNull()
  })

  it("says the API's own words when the new name is taken, and stays open", async () => {
    // A sibling of `Brand`, so renaming onto it collides. `Logos` would not:
    // it is *inside* Brand, and the rule is about siblings.
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Archive')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('A folder of that name is already here.')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toBeInTheDocument()
    expect(state.folders.some((folder) => folder.name === 'Brand')).toBe(true)
  })

  it('will not offer a folder its own subtree as somewhere to move to', async () => {
    await openMedia()
    await choose('Brand', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-disabled', 'true')
    // Brand sits at the root, so the tree opens with it closed — its own
    // subtree is the thing being asserted about, so unfold it first.
    brand.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveAttribute('aria-disabled', 'true')
    // The root always takes anything back.
    expect(screen.getByRole('treeitem', { name: 'No folder' })).not.toHaveAttribute('aria-disabled')
  })

  it('does not remember an unsaved destination pick when the move dialog reopens', async () => {
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Archive', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await choose('Archive', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('moves a folder through the tree', async () => {
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Archive', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => {
      const brand = state.folders.find((folder) => folder.name === 'Brand')!
      const archive = state.folders.find((folder) => folder.name === 'Archive')!
      expect(archive.parentId).toBe(brand.id)
    })
  })
})
