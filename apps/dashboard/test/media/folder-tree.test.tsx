import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FolderView } from '@/api/hooks/folders'
import { FolderTree } from '@/components/media/folder-tree'

const f = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as FolderView

const world = [f('brand', 'Brand'), f('logos', 'Logos', 'brand'), f('shots', 'Screenshots')]

function draw(overrides: Partial<ComponentProps<typeof FolderTree>> = {}) {
  const onChange = vi.fn()
  render(
    <FolderTree
      folders={world}
      value={null}
      onChange={onChange}
      label="Destination folder"
      {...overrides}
    />,
  )
  return { onChange }
}

const rowNames = () =>
  screen.getAllByRole('treeitem').map((row) => row.getAttribute('aria-label') ?? row.textContent)

describe('FolderTree', () => {
  it('is one named tree of rows, with the root selected and holding the rest', () => {
    draw()
    const tree = screen.getByRole('tree', { name: 'Destination folder' })
    expect(tree).toBeInTheDocument()
    const root = screen.getByRole('treeitem', { name: 'No folder' })
    expect(root).toHaveAttribute('aria-selected', 'true')
    expect(root).toHaveAttribute('aria-level', '1')
    expect(root).toHaveAttribute('aria-expanded', 'true')
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-level', '2')
    expect(brand).toHaveAttribute('aria-posinset', '1')
    expect(brand).toHaveAttribute('aria-setsize', '2')
  })

  it('is one tab stop, not one per row', () => {
    draw()
    const rows = screen.getAllByRole('treeitem')
    expect(rows.filter((row) => row.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(rows[0]).toHaveAttribute('tabindex', '0')
  })

  it('chooses a folder on click', async () => {
    const { onChange } = draw()
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    expect(onChange).toHaveBeenCalledWith('brand')
  })

  it('opens a folder with the right arrow and closes it with the left', async () => {
    draw()
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    brand.focus()
    expect(brand).toHaveAttribute('aria-expanded', 'false')
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveAttribute('aria-expanded', 'true')
    expect(rowNames()).toContain('Logos')
    await userEvent.keyboard('{ArrowLeft}')
    expect(rowNames()).not.toContain('Logos')
  })

  it('walks into an open folder with the right arrow and back out with the left', async () => {
    draw({ value: 'logos' })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    brand.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
  })

  it('moves down and up the visible rows, and to the ends', async () => {
    draw()
    screen.getByRole('treeitem', { name: 'No folder' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('treeitem', { name: 'Screenshots' })).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveFocus()
  })

  it('chooses with Enter and with Space', async () => {
    const { onChange } = draw()
    screen.getByRole('treeitem', { name: 'Screenshots' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledWith('shots')
    await userEvent.keyboard(' ')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('shows a refused folder, says why, and will not choose it', async () => {
    const { onChange } = draw({ refuse: (folder) => (folder.id === 'brand' ? 'Not there.' : null) })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-disabled', 'true')
    expect(brand).toHaveTextContent('Not there.')
    await userEvent.click(brand)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps a refused row reachable, so its reason can be read', async () => {
    draw({ refuse: (folder) => (folder.id === 'brand' ? 'Not there.' : null) })
    screen.getByRole('treeitem', { name: 'No folder' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
  })
})
