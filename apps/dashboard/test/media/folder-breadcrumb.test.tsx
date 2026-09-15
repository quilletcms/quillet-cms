import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FolderBreadcrumb } from '@/components/media/folder-breadcrumb'
import { fx, type FolderView } from '../msw/fixtures'

/** A chain of folders, each inside the one before, top-down. */
function chain(names: string[]): FolderView[] {
  const made: FolderView[] = []
  let at: string | null = null
  for (const name of names) {
    const folder = fx.folderView({ name, parentId: at })
    made.push(folder)
    at = folder.id
  }
  return made
}

/** The crumbs as a person reads them, in order. */
function crumbs(): string[] {
  const path = screen.getByRole('navigation', { name: 'Folder path' })
  return within(path)
    .getAllByRole('listitem')
    .map((item) => item.textContent?.trim() ?? '')
}

describe('FolderBreadcrumb', () => {
  it('walks every ancestor of the folder being viewed, root first', () => {
    const folders = chain(['Brand', 'Logos', 'Dark'])
    render(<FolderBreadcrumb folders={folders} at={folders[2].id} onNavigate={vi.fn()} />)
    expect(crumbs()).toEqual(['All files', 'Brand', 'Logos', 'Dark'])
  })

  it('stays exact on a legal tree at the full depth the API allows', () => {
    const folders = chain(['One', 'Two', 'Three', 'Four', 'Five'])
    render(<FolderBreadcrumb folders={folders} at={folders[4].id} onNavigate={vi.fn()} />)
    // Five folders and the root, and no sixth entry: the walk used to be
    // bounded by `steps <= MAX_FOLDER_DEPTH`, which permitted six.
    expect(crumbs()).toEqual(['All files', 'One', 'Two', 'Three', 'Four', 'Five'])
  })

  // The API refuses to create one (`ancestorsOf` in `assets/folders/tree.ts`),
  // so this is defence in depth — but a link budget would have walked a cycle
  // round and round until it ran out, emitting the same folder several times
  // under the same React key. A visited set stops the first time it comes back
  // to something it has already drawn.
  it('stops cleanly on a cycle rather than drawing a folder twice', () => {
    const brand = fx.folderView({ name: 'Brand' })
    const logos = fx.folderView({ name: 'Logos', parentId: brand.id })
    const cycled = { ...brand, parentId: logos.id }
    render(<FolderBreadcrumb folders={[cycled, logos]} at={logos.id} onNavigate={vi.fn()} />)
    expect(crumbs()).toEqual(['All files', 'Brand', 'Logos'])
  })

  it('names the folder being viewed as the current page, and the rest as ways back', async () => {
    const onNavigate = vi.fn()
    const [brand, logos] = chain(['Brand', 'Logos'])
    render(<FolderBreadcrumb folders={[brand, logos]} at={logos.id} onNavigate={onNavigate} />)
    expect(screen.getByText('Logos')).toHaveAttribute('aria-current', 'page')
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onNavigate).toHaveBeenCalledWith(brand.id)
  })
})
