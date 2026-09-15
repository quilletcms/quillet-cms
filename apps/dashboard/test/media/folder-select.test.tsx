import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FolderSelect } from '@/components/media/folder-select'
import { fx, type FolderView } from '../msw/fixtures'

/**
 * The tree §4.4 of the spec is about: two folders legitimately named "Logos",
 * one under "Brand" and one under "Press".
 *
 * Handed to the component in an order that is neither creation order nor path
 * order, because half of what is under test is that the component does the
 * sorting rather than inheriting whatever order the API happened to return.
 */
function sameLeafNameTwice(): {
  folders: FolderView[]
  brand: FolderView
  press: FolderView
  brandLogos: FolderView
  pressLogos: FolderView
} {
  const brand = fx.folderView({ name: 'Brand' })
  const press = fx.folderView({ name: 'Press' })
  const brandLogos = fx.folderView({ name: 'Logos', parentId: brand.id })
  const pressLogos = fx.folderView({ name: 'Logos', parentId: press.id })
  return {
    folders: [pressLogos, brand, press, brandLogos],
    brand,
    press,
    brandLogos,
    pressLogos,
  }
}

/** The options as a person reads them, top to bottom. */
function labels(): string[] {
  return screen.getAllByRole('option').map((option) => option.textContent ?? '')
}

describe('FolderSelect', () => {
  /**
   * Spec §8: "a `<select>` of the flat folder list **with its paths
   * rendered**", and §4.4 says why. Both of these folders are called "Logos".
   * Without the path the select shows the same word twice and there is no way
   * to tell which one moves the file where.
   *
   * Asserted on the option *text*, which is the gap this closes: every other
   * test of this control selects by `value`, so replacing the whole path with
   * its last segment left the dashboard suite entirely green.
   */
  it('labels every option with its full path, so two folders named the same are told apart', () => {
    const { folders, brandLogos, pressLogos } = sameLeafNameTwice()
    render(<FolderSelect folders={folders} value={null} onChange={vi.fn()} id="folder" />)

    const underBrand = screen.getByRole('option', { name: 'Brand / Logos' })
    const underPress = screen.getByRole('option', { name: 'Press / Logos' })
    // Not merely two options that read differently: each path has to belong to
    // the folder it names, or the control would be lying about where the file
    // is going while still looking right.
    expect(underBrand).toHaveValue(brandLogos.id)
    expect(underPress).toHaveValue(pressLogos.id)
  })

  /**
   * And in path order, so a folder sits next to its parent rather than
   * wherever it happened to be created. The list arrives here deliberately
   * shuffled, so this fails if the `.sort` goes.
   */
  it('orders the options by path, whatever order the folders arrive in', () => {
    const { folders } = sameLeafNameTwice()
    render(<FolderSelect folders={folders} value={null} onChange={vi.fn()} id="folder" />)

    expect(labels()).toEqual(['No folder', 'Brand', 'Brand / Logos', 'Press', 'Press / Logos'])
  })

  /**
   * The root option is first and stays first — it is not a folder, so it has
   * no path to sort by, and a list that sorted it in among the folders would
   * put "No folder" somewhere between "Brand" and "Press".
   */
  it('keeps the root at the top and hands back null when it is chosen', async () => {
    const onChange = vi.fn()
    const { folders, brandLogos } = sameLeafNameTwice()
    render(
      <FolderSelect folders={folders} value={brandLogos.id} onChange={onChange} id="folder" />,
    )

    expect(labels()[0]).toBe('No folder')
    await userEvent.selectOptions(screen.getByLabelText('Folder'), '')
    expect(onChange).toHaveBeenCalledWith(null)
  })
})
