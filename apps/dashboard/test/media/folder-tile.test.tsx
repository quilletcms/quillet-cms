import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssetTile } from '@/components/media/asset-tile'
import { FolderTile } from '@/components/media/folder-tile'
import { fx } from '../msw/fixtures'

describe('FolderTile', () => {
  // The design intent is that a folder and a file read as one kind of card,
  // and the only thing holding them together is the shared `TILE_BUTTON`:
  // while the classes were copied, either side could have drifted with
  // nothing but the eye to notice.
  it('is drawn in the same frame a file is', () => {
    const file = render(<AssetTile asset={fx.assetView()} onOpen={vi.fn()} />)
    const fileClasses = screen.getByRole('button').className
    file.unmount()

    render(<FolderTile folder={fx.folderView({ name: 'Brand' })} onOpen={vi.fn()} />)
    expect(screen.getByRole('button')).toHaveClass(fileClasses, { exact: true })
  })

  it('is named by the folder, and hands it back on a click', async () => {
    const onOpen = vi.fn()
    const brand = fx.folderView({ name: 'Brand' })
    render(<FolderTile folder={brand} onOpen={onOpen} />)
    // The glyph is decorative, so the name is the whole accessible name.
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    expect(onOpen).toHaveBeenCalledWith(brand)
  })
})
