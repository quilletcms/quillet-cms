import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssetTile, TILE_FRAME, TILE_HOVER } from '@/components/media/asset-tile'
import { FolderTile } from '@/components/media/folder-tile'
import { DROP_OVER } from '@/components/media/use-drag-move'
import { dataTransfer } from '../builder/world'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'

describe('FolderTile', () => {
  /**
   * The two cards a person compares, and what the rendered DOM says they
   * agree on.
   *
   * The folder tile lives in the picker now — the Media page keeps its folders
   * in the panel — and sits beside the picker's file options, which are drawn
   * in `TILE_FRAME`. So that is the frame it has to keep, every class of it:
   * `FolderTile` renders `cn(TILE_FRAME, TILE_HOVER, …)`, and tailwind-merge
   * drops a base class whenever a later one contests the same property, so a
   * folder card that added `rounded-none` or `p-4` loses `rounded-xl` or `p-2`
   * from its rendered list and this fails.
   *
   * The Media page's file card is a different shape since the redesign — the
   * picture runs to its edges (spec §5.4) — but it still answers a pointer the
   * way every card does. `TILE_HOVER` is the half that has to match, and it
   * drifted once, when `hover:border-ring/40` lived only on the file card.
   *
   * Neither side catches a class *added* that contests nothing:
   * `cn(TILE_FRAME, 'shadow-lg')` still carries every shared class and still
   * passes. An exact comparison would catch it and there is nothing exact to
   * compare against — the file card legitimately adds the focus ring a button
   * needs.
   */
  it('is drawn in the picker’s frame, and tints like a file card', () => {
    const file = render(<AssetTile asset={fx.assetView()} onOpen={vi.fn()} />)
    const fileClasses = screen.getByRole('button').className.split(' ')
    file.unmount()

    renderWithProviders(<FolderTile folder={fx.folderView({ name: 'Brand' })} onOpen={vi.fn()} />)
    const frame = screen.getByTestId('folder-tile')
    // Both sides read off the rendered DOM, which is the point: the constants
    // agree by construction, and it is what `cn` left of them that either card
    // actually draws.
    for (const cls of `${TILE_FRAME} ${TILE_HOVER}`.split(' ')) {
      expect(frame).toHaveClass(cls)
    }
    for (const cls of TILE_HOVER.split(' ')) {
      expect(fileClasses).toContain(cls)
    }
  })

  it('is named by the folder, and hands it back on a click', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(<FolderTile folder={brand} onOpen={onOpen} />)
    // The glyph is decorative, so the name is the whole accessible name.
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })

  /**
   * A tile is a way in and nothing else.
   *
   * It used to carry a `⋯` menu, a drop target and a drag source, back when
   * the Media page drew folders as tiles. That page shows the structure in
   * the shell's left panel now, where all three live and are covered by
   * `folder-nav.test.tsx`; the asset picker is the only caller left, and it
   * never wanted any of them. This pins the absence, because a capability
   * that creeps back onto a "choose a file" dialog is exactly the kind of
   * thing nobody notices.
   */
  it('offers no menu, takes no drop, and cannot be picked up', () => {
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(<FolderTile folder={brand} onOpen={vi.fn()} />)
    const frame = screen.getByTestId('folder-tile')

    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
    expect(frame).not.toHaveAttribute('draggable')

    const data = dataTransfer()
    fireEvent.dragEnter(frame, { dataTransfer: data })
    fireEvent.dragOver(frame, { dataTransfer: data })
    for (const cls of DROP_OVER.split(' ')) expect(frame).not.toHaveClass(cls)
  })
})
