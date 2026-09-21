import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { renderWithProviders } from '../render'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'
import { copy } from '@/lib/copy'

const url = (id: string) => `${window.location.origin}/d/v1/${fx.project.slug}/assets/${id}`

function open(value = 'Intro.\n', onChange = vi.fn()) {
  renderWithProviders(
    <MarkdownDocumentEditor
      slug={fx.project.slug}
      documentKey="guides/intro"
      locale="en-US"
      value={value}
      onChange={onChange}
      expanded={false}
      onExpandedChange={() => {}}
    />,
  )
  return onChange
}

/**
 * A paste carrying a file, which jsdom has no constructor for.
 *
 * `getData` is not optional padding: ProseMirror reads the plain text and the
 * HTML off every paste before it asks anybody whether they want the event, so
 * a bare `{ files }` is a `TypeError` out of an event handler rather than a red
 * test.
 */
function clipboardWith(file: File): DataTransfer {
  return {
    files: [file],
    items: [],
    types: ['Files'],
    getData: () => '',
  } as unknown as DataTransfer
}

describe('an image in a Markdown document', () => {
  it('inserts the library file as its public delivery URL, with the file’s alt', async () => {
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero', visibility: 'public' })
    state.assets.push(asset)
    const onChange = open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'hero.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    // The URL the API hands out, with no `?w=`: the site decides how to scale
    // (§2).
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(`Intro.\n\n![A hero](${url(asset.id)})\n`),
    )
  })

  it('round-trips what it inserted through the serialiser, and nothing else', async () => {
    // The one assertion that pins the *node*: an image inserted into an empty
    // body is read back out as `![alt](src)` and no other spelling of it.
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    const onChange = open('')

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'hero.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(`![A hero](${url(asset.id)})\n`))
  })

  it('lists a private file and refuses it, in the sentence the API uses', async () => {
    state.assets.push(fx.storedAsset({ name: 'secret.png', visibility: 'private' }))
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    const tile = await within(dialog).findByRole('option', { name: /secret\.png/ })
    // Listed rather than filtered away: somebody who knows the file is there
    // has to learn why it cannot be used, not be told it does not exist.
    expect(tile).toHaveAttribute('aria-disabled', 'true')
    expect(tile).toHaveAccessibleDescription(copy.privateNotInMarkdown)

    await userEvent.click(tile)
    expect(within(dialog).getByRole('button', { name: 'Choose' })).toBeDisabled()
  })

  it('offers only images', async () => {
    state.assets.push(fx.storedAsset({ name: 'brochure.pdf', mime: 'application/pdf' }))
    state.assets.push(fx.storedAsset({ name: 'hero.png' }))
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await within(dialog).findByRole('option', { name: /hero\.png/ })
    expect(within(dialog).queryByRole('option', { name: /brochure\.pdf/ })).toBeNull()
  })

  it('uploads from the picker and inserts what landed, public and without asking', async () => {
    const onChange = open()
    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }))

    const upload = await screen.findByRole('dialog', { name: 'Upload files' })
    // Public is the only answer a Markdown image can have, so there is nothing
    // to choose and nothing to get wrong (§3.2).
    expect(within(upload).queryByLabelText('Visibility')).toBeNull()
    expect(
      within(upload).getByText(
        'Choose where these files go. They are uploaded as public files, because a Markdown body can only use a public file.',
      ),
    ).toBeInTheDocument()
    await userEvent.upload(
      within(upload).getByLabelText(/Add files/),
      new File([fx.pngBytes2x2], 'fresh.png', { type: 'image/png' }),
    )
    await userEvent.click(within(upload).getByRole('button', { name: /^Upload/ }))

    await waitFor(() => {
      const [markdown] = onChange.mock.calls.at(-1) ?? []
      expect(markdown).toMatch(/!\[\]\(http.+\/assets\/[a-z2-7]{26}\)\n$/)
    })
    expect(state.assets.at(-1)!.visibility).toBe('public')
  })

  it('uploads a pasted image through the same queue and inserts it when it lands', async () => {
    const onChange = open()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste(
      clipboardWith(new File([fx.pngBytes2x2], 'pasted.png', { type: 'image/png' })),
    )

    await waitFor(() => {
      const [markdown] = onChange.mock.calls.at(-1) ?? []
      expect(markdown).toMatch(/!\[\]\(http.+\/assets\/[a-z2-7]{26}\)/)
    })
    expect(state.assets.at(-1)!.visibility).toBe('public')
  })

  it('inserts nothing when an upload is refused, and says what the API said', async () => {
    state.uploadsUntilRateLimited = 0
    const onChange = open()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste(
      clipboardWith(new File([fx.pngBytes2x2], 'pasted.png', { type: 'image/png' })),
    )

    expect(await screen.findByText(/Too many uploads at once/)).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('edits the alt and the title of an image already in the body', async () => {
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    const onChange = vi.fn()
    open(`![A hero](${url(asset.id)})\n`, onChange)

    await userEvent.click(await screen.findByRole('img', { name: 'A hero' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Image description' }))

    const alt = await screen.findByRole('textbox', { name: 'Alt text' })
    await userEvent.clear(alt)
    await userEvent.type(alt, 'A better hero')
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Shown on hover')
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        `![A better hero](${url(asset.id)} "Shown on hover")\n`,
      ),
    )
  })
})
