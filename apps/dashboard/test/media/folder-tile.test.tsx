import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssetTile, TILE_FRAME } from '@/components/media/asset-tile'
import { FolderTile } from '@/components/media/folder-tile'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'

describe('FolderTile', () => {
  // The design intent is that a folder and a file read as one kind of card.
  // Task 8 splits the tile into an open button and a separate delete button —
  // a button cannot nest inside a button — so the two are no longer one
  // element with one identical class string; what is still shared, and still
  // worth pinning, is the frame itself: every class `TILE_FRAME` names is on
  // both cards. Checked class by class rather than as a single `toHaveClass`
  // call on the whole string, so a frame that gained one of `AssetTile`'s
  // classes and dropped another could not read as unchanged.
  it('is drawn in the same frame a file is', () => {
    const file = render(<AssetTile asset={fx.assetView()} onOpen={vi.fn()} />)
    const fileClasses = screen.getByRole('button').className.split(' ')
    file.unmount()

    renderWithProviders(
      <FolderTile
        folder={fx.folderView({ name: 'Brand' })}
        onOpen={vi.fn()}
        slug={fx.project.slug}
      />,
    )
    const frame = screen.getByTestId('folder-tile')
    for (const cls of TILE_FRAME.split(' ')) {
      expect(frame).toHaveClass(cls)
      expect(fileClasses).toContain(cls)
    }
  })

  it('is named by the folder, and hands it back on a click', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(<FolderTile folder={brand} onOpen={onOpen} slug={fx.project.slug} />)
    // The glyph is decorative, so the name is the whole accessible name — an
    // exact match, so this cannot be satisfied by the delete button's own
    // "Delete Brand".
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })

  // The nested-button bug this shape exists to avoid, pinned the other way
  // round: pressing the delete affordance must not also open the folder, the
  // way a `<button>` inside a `<button>` would have made unavoidable.
  it('offers a delete affordance of its own, named after the folder, that does not open it', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(<FolderTile folder={brand} onOpen={onOpen} slug={fx.project.slug} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Brand' }))
    expect(onOpen).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: 'Delete this folder?' })
    expect(dialog).toHaveTextContent('Brand')
  })
})
