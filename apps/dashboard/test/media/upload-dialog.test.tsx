import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FolderView } from '@/api/hooks/folders'
import { UploadDialog, type QueuedUpload } from '@/components/media/upload-dialog'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'

const f = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as FolderView
const folders = [f('brand', 'Brand'), f('logos', 'Logos', 'brand')]

const png = (name: string) => new File([fx.pngBytes2x2], name, { type: 'image/png' })
const pdf = (name: string) => new File([new Uint8Array(4)], name, { type: 'application/pdf' })
// Well under the project's default 25 MB cap (so only the *field's* maxBytes
// refuses it, not the deployment's) and — this is the part that matters —
// well under 2**32: `URL.createObjectURL` on a File whose spoofed `.size`
// exceeds Uint32 range crashes the Node process outright (node_blob.cc:429,
// `Assertion failed: args[2]->IsUint32()`), independent of anything under
// test here. Confirmed with a two-line repro outside any test harness.
const huge = (name: string) => {
  const made = png(name)
  Object.defineProperty(made, 'size', { value: 5_000_000 })
  return made
}

/**
 * The dialog, with `files` already added through its own Add files input.
 *
 * It opens empty — nothing hands it files any more — so every test that wants
 * rows puts them in the way a person does.
 */
async function open(files: File[], overrides: Record<string, unknown> = {}) {
  const onConfirm = vi.fn<(items: QueuedUpload[]) => void>()
  const onOpenChange = vi.fn()
  await renderWithProviders(
    <UploadDialog
      slug="acme"
      open
      onOpenChange={onOpenChange}
      defaultFolderId={null}
      folders={folders}
      onConfirm={onConfirm}
      {...overrides}
    />,
  )
  const dialog = await screen.findByRole('dialog', { name: 'Upload files' })
  if (files.length > 0) {
    await userEvent.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, files)
  }
  return { onConfirm, onOpenChange, dialog }
}

const confirm = () => screen.getByRole('button', { name: /^Upload \d+ file/ })

describe('the upload dialog', () => {
  it('opens empty, says so, and offers nothing to send', async () => {
    await open([])
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    expect(screen.getByText('Drop files here, or choose them with Add files.')).toBeInTheDocument()
    expect(screen.getByText('Nothing to upload yet.')).toBeInTheDocument()
    expect(confirm()).toBeDisabled()
  })

  it('takes files dropped onto it, and says so while one is overhead', async () => {
    const { dialog } = await open([])
    const zone = within(dialog).getByTestId('upload-dialog-drop-target')
    const files = [png('dropped.png')]

    fireEvent.dragEnter(zone, { dataTransfer: { files, types: ['Files'] } })
    expect(await within(dialog).findByText('Drop files here')).toBeInTheDocument()

    fireEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } })
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
    expect(within(screen.getByRole('listitem')).getByText('dropped.png')).toBeInTheDocument()
    expect(within(dialog).queryByText('Drop files here')).toBeNull()
  })

  it('lists a row per file and counts them on the button', async () => {
    await open([png('hero.png'), pdf('terms.pdf')])
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('hero.png')).toBeInTheDocument()
    expect(confirm()).toHaveAccessibleName('Upload 2 files')
  })

  it('says "1 file" rather than "1 files"', async () => {
    await open([png('hero.png')])
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
  })

  it('keeps each row’s preview narrow instead of letting it swallow the row', async () => {
    // Regression: `cn('w-20 shrink-0', TILE_THUMB)` merged `w-20` and
    // `TILE_THUMB`'s own `w-full` with tailwind-merge, which keeps the last
    // conflicting class — so `w-full` from `TILE_THUMB` won and the preview
    // box swallowed the row, collapsing the alt-text field beside it to zero
    // width. jsdom never lays anything out, so only a class assertion can
    // catch this.
    await open([png('hero.png')])
    const [row] = screen.getAllByRole('listitem')
    const preview = row.firstElementChild
    expect(preview).toHaveClass('w-20', 'shrink-0')
  })

  it('sends the destination, the visibility and each row’s own alt text', async () => {
    const { onConfirm } = await open([png('hero.png'), pdf('terms.pdf')])
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    const [first, second] = screen.getAllByLabelText(/^Alt text for /)
    await userEvent.type(first, 'A wide shot of the lobby')
    await userEvent.type(second, 'The terms')
    await userEvent.click(confirm())
    expect(onConfirm).toHaveBeenCalledWith([
      {
        file: expect.objectContaining({ name: 'hero.png' }),
        alt: 'A wide shot of the lobby',
        visibility: 'private',
        folderId: 'brand',
      },
      {
        file: expect.objectContaining({ name: 'terms.pdf' }),
        alt: 'The terms',
        visibility: 'private',
        folderId: 'brand',
      },
    ])
  })

  it('leaves alt out entirely when nobody typed one', async () => {
    const { onConfirm } = await open([png('hero.png')])
    await userEvent.click(confirm())
    expect(onConfirm.mock.calls[0][0][0].alt).toBeUndefined()
  })

  it('opens pointing at the folder it was told to', async () => {
    await open([png('hero.png')], { defaultFolderId: 'logos' })
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows a refused file with its reason and leaves it out of the upload', async () => {
    const { onConfirm } = await open([png('hero.png'), huge('enormous.png')], {
      maxBytes: 1_000,
    })
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[1]).getByRole('alert')).toHaveTextContent('this field allows at most 1000 B')
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
    await userEvent.click(confirm())
    expect(onConfirm.mock.calls[0][0]).toHaveLength(1)
  })

  it('lists every reason and offers no upload when nothing can go', async () => {
    await open([huge('a.png'), huge('b.png')], { maxBytes: 1_000 })
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Upload/ })).toBeDisabled()
  })

  it('drops one row without touching the others', async () => {
    await open([png('hero.png'), pdf('terms.pdf')])
    await userEvent.click(screen.getByRole('button', { name: 'Remove hero.png' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
  })

  it('appends files chosen from Add files', async () => {
    await open([png('hero.png')])
    const input = screen.getByRole('dialog').querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, pdf('terms.pdf'))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
  })

  it('confirms nothing on Cancel', async () => {
    const { onConfirm, onOpenChange } = await open([png('hero.png')])
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes itself once it has confirmed', async () => {
    const { onOpenChange } = await open([png('hero.png')])
    await userEvent.click(confirm())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
