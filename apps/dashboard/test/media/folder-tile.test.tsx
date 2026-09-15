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
   * Task 8 split the folder tile into an open button and a separate delete
   * button — a button cannot nest inside a button — so the two cards are no
   * longer one element with one identical class string. What is still shared
   * is `TILE_FRAME`, the box, and `TILE_HOVER`, how it answers a pointer;
   * every class either constant names has to survive onto both.
   *
   * The two sides catch different things, and this says which, because an
   * earlier version of this comment claimed they catch the same thing:
   *
   * - **The folder side** catches an *override*. `FolderTile` renders
   *   `cn(TILE_FRAME, TILE_HOVER, …)`, and tailwind-merge drops a base class
   *   whenever a later one contests the same property — so a folder card that
   *   added `rounded-none` or `p-4` loses `rounded-xl` or `p-2` from its
   *   rendered list and this fails.
   * - **The file side** catches no override at all, because there is no merge
   *   to do it: `AssetTile` renders `className={TILE_BUTTON}`, a plain
   *   template literal, so every class in that string reaches the DOM and a
   *   contesting one added beside it would simply sit there too. What it does
   *   catch is a `TILE_BUTTON` that stopped being built out of `TILE_FRAME`
   *   and `TILE_HOVER` — which is the drift that actually happened once, when
   *   `hover:border-ring/40` lived only on the file card.
   *
   * Neither side catches a class *added* that contests nothing:
   * `cn(TILE_FRAME, 'shadow-lg')` still carries every shared class and still
   * passes. An exact comparison would catch it and there is nothing exact to
   * compare against — the file card legitimately adds the focus ring a button
   * needs, and the folder card the `group/folder relative` its delete overlay
   * sits in.
   */
  it('is drawn in the same frame a file is, and tints like one', () => {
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
    for (const cls of `${TILE_FRAME} ${TILE_HOVER}`.split(' ')) {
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
    // exact match, so this cannot be satisfied by the actions menu's own
    // "Actions for Brand".
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })

  // The nested-button bug this shape exists to avoid, pinned the other way
  // round: pressing the actions menu — and choosing Delete from it — must not
  // also open the folder, the way a `<button>` inside a `<button>` would have
  // made unavoidable.
  it('offers a delete affordance of its own, named after the folder, that does not open it', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(<FolderTile folder={brand} onOpen={onOpen} slug={fx.project.slug} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Brand' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(onOpen).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: 'Delete this folder?' })
    expect(dialog).toHaveTextContent('Brand')
  })

  // `manageable` off, which is how the picker reuses this tile: the folder is
  // still a place to go, and destroying it is not on offer. Asserted on the
  // same render as the open button, so it cannot pass on a tile that drew
  // nothing at all.
  it('leaves the delete affordance out when it is not manageable', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    renderWithProviders(
      <FolderTile folder={brand} onOpen={onOpen} slug={fx.project.slug} manageable={false} />,
    )
    expect(screen.queryByRole('button', { name: 'Actions for Brand' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })

  /**
   * `manageable={false}` is what the picker leans on for "no internal move
   * here" (spec §10) — not the coincidence that it also happens to pass no
   * `onMoveInto`. So this drags an asset onto a tile that *is* handed that
   * handler while `manageable` is off, and pins that the gate itself refuses
   * the drop: no highlight while the drag is over it, and nothing fires on
   * release. A caller that flips `manageable` back on later gets a tile that
   * starts taking the offer, without this test having to change.
   */
  it('takes no internal-move drop while not manageable, even when handlers are offered', () => {
    const asset = fx.assetView()
    const onMoveInto = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })

    render(
      <>
        <AssetTile asset={asset} onOpen={vi.fn()} draggable />
        <FolderTile
          folder={brand}
          onOpen={vi.fn()}
          slug={fx.project.slug}
          manageable={false}
          onMoveInto={onMoveInto}
        />
      </>,
    )

    const source = screen.getByRole('button', { name: new RegExp(asset.name) })
    const target = screen.getByTestId('folder-tile')
    const data = dataTransfer()

    fireEvent.dragStart(source, { dataTransfer: data })
    fireEvent.dragEnter(target, { dataTransfer: data })
    fireEvent.dragOver(target, { dataTransfer: data })
    for (const cls of DROP_OVER.split(' ')) expect(target).not.toHaveClass(cls)
    fireEvent.drop(target, { dataTransfer: data })
    fireEvent.dragEnd(source, { dataTransfer: data })

    expect(onMoveInto).not.toHaveBeenCalled()
  })

  /**
   * A folder tile takes no dropped file, on either surface.
   *
   * It used to: a drop here opened the upload dialog with this folder already
   * chosen, and `manageable` deliberately did *not* gate it, because that was
   * an upload rather than management. That whole affordance is gone — an
   * upload is started from the dialog and nowhere else — so what this pins is
   * the absence, on a tile with every capability turned on.
   */
  it('takes no OS file drop at all — a folder tile is not an upload target', async () => {
    const brand = fx.folderView({ name: 'Brand' })
    const files = [new File(['x'], 'dropped.png', { type: 'image/png' })]
    const onMoveInto = vi.fn()

    // Fully manageable — providers because that renders the actions menu,
    // whose delete mutation wants a QueryClient. The point is that even the
    // tile with every capability turned on takes no file.
    renderWithProviders(
      <FolderTile folder={brand} onOpen={vi.fn()} slug={fx.project.slug} onMoveInto={onMoveInto} />,
    )

    const target = screen.getByTestId('folder-tile')
    fireEvent.dragEnter(target, { dataTransfer: { files, types: ['Files'] } })
    fireEvent.drop(target, { dataTransfer: { files, types: ['Files'] } })

    // Not even on a fully manageable tile: an upload is started from the
    // dialog, and a listing is not a place files land.
    expect(onMoveInto).not.toHaveBeenCalled()
    expect(target.className).not.toContain(DROP_OVER.split(' ')[0])
  })
})
