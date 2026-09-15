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
  // worth pinning, is the frame itself: every class `TILE_FRAME` names
  // survives onto both cards.
  //
  // What that catches, exactly: an *override* on either side. Both call sites
  // run their classes through `cn`, and tailwind-merge drops a base class
  // whenever a later one contests the same property — so a card that added
  // `rounded-none` or `p-4` loses `rounded-xl` or `p-2` from its rendered list
  // and this fails. That is the drift worth a test, because it is silent:
  // nothing but the eye would otherwise notice the two cards stopped matching.
  //
  // What it does not catch, so the prose does not claim coverage that is not
  // here: a class *added* that contests nothing. `cn(TILE_BUTTON, 'shadow-lg')`
  // still carries every class of `TILE_FRAME` and still passes. An exact
  // comparison would catch it, but there is nothing exact to compare against —
  // `AssetTile` legitimately renders `TILE_BUTTON`, which is `TILE_FRAME` plus
  // the hover tint and the focus ring a card that is a button needs, while the
  // folder tile's frame adds the `group/folder relative` its delete overlay
  // sits in. The shared part is the whole of what the two agree on.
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
      // Both sides read off the rendered DOM, which is the point: the
      // constants agree by construction, and it is what `cn` left of them
      // that either card actually draws.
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

  // `deletable` off, which is how the picker reuses this tile: the folder is
  // still a place to go, and destroying it is not on offer. Asserted on the
  // same render as the open button, so it cannot pass on a tile that drew
  // nothing at all.
  it('leaves the delete affordance out when it is not deletable', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(
      <FolderTile folder={brand} onOpen={onOpen} slug={fx.project.slug} deletable={false} />,
    )
    expect(screen.queryByRole('button', { name: 'Delete Brand' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })
})
