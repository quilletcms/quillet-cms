import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { renderHookWithProviders, renderWithProviders } from '../render'
import { MarkdownDocumentEditor } from '@/components/editor/markdown-document-editor'
import { useImagePaste } from '@/components/editor/use-image-paste'
import { parseMarkdown } from '@/lib/markdown/parse'
import { copy } from '@/lib/copy'

/** What a body stores: the delivery path, with no origin in front of it. */
const url = (id: string) => `/d/v1/${fx.project.slug}/assets/${id}`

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

/** A paste carrying markup, which is how the editor's own copies come back. */
function htmlOf(html: string): DataTransfer {
  return {
    files: [],
    items: [],
    types: ['text/html'],
    getData: (type: string) => (type === 'text/html' ? html : ''),
  } as unknown as DataTransfer
}

/** A drag carrying a file, which jsdom has no constructor for either. */
function dragWith(file: File): DragEvent {
  return {
    dataTransfer: { files: [file], types: ['Files'] },
    clientX: 5,
    clientY: 5,
  } as unknown as DragEvent
}

describe('an image in a Markdown document', () => {
  it('inserts the library file as its delivery path, with the file’s alt', async () => {
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero', visibility: 'public' })
    state.assets.push(asset)
    const onChange = open()

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'hero.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    // The delivery path, with no origin and no `?w=`: the body outlives the
    // host it was written on, and the site decides how to scale (§2).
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
      expect(markdown).toMatch(/!\[\]\(\/d\/v1\/[^/)]+\/assets\/[a-z2-7]{26}\)\n$/)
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
      expect(markdown).toMatch(/!\[\]\(\/d\/v1\/[^/)]+\/assets\/[a-z2-7]{26}\)/)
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

  it('draws it from the API even though the body stores a path', async () => {
    // The body is origin-less so it survives a move; the browser still has to
    // be told which origin the path belongs to, or it would ask the dashboard
    // for it (`asset-path.ts`).
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    open(`![A hero](${url(asset.id)})\n`)

    const picture = await screen.findByRole('img', { name: 'A hero' })
    expect(picture).toHaveAttribute('src', `${window.location.origin}${url(asset.id)}`)
  })

  it('keeps the path when an image is copied and pasted back into the body', async () => {
    // Out through the clipboard as HTML, in through `parseHTML` — the one
    // round trip that would otherwise put the origin back into a saved body.
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    const onChange = open(`![A hero](${url(asset.id)})\n`)

    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste(
      htmlOf(`<p><img src="${window.location.origin}${url(asset.id)}" alt="A hero"></p>`),
    )

    await waitFor(() => {
      const [markdown] = onChange.mock.calls.at(-1) ?? []
      expect(markdown).toContain(`![A hero](${url(asset.id)})`)
      expect(markdown).not.toContain(window.location.origin)
    })
  })

  it('puts a picture after an empty code block rather than inside it', async () => {
    // An empty fence is empty exactly the way an empty paragraph is, and the
    // difference is what the schema says it may hold: filling one with an
    // image is an insert ProseMirror throws away, so the block is asked rather
    // than assumed.
    const asset = fx.storedAsset({ name: 'hero.png', alt: 'A hero' })
    state.assets.push(asset)
    const onChange = open('```js\n```\n')

    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'hero.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        `\`\`\`js\n\`\`\`\n\n![A hero](${url(asset.id)})\n`,
      ),
    )
  })

  it('reaches the description control with an arrow even while it refuses', async () => {
    // One tab stop, and it has to be able to land somewhere: `disabled` would
    // make the control unreachable, and the keyboard would step over the one
    // control that can say why it does nothing.
    open()
    const link = await screen.findByRole('button', { name: 'Link' })
    link.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')

    const description = screen.getByRole('button', { name: 'Image description' })
    expect(description).toHaveFocus()
    expect(description).toHaveAttribute('tabindex', '0')
    expect(description).toHaveAttribute('aria-disabled', 'true')
    // Reaching it is only half of it: it has to say what would make it work,
    // and it has to look unavailable. `aria-disabled` announces the state and
    // carries none of the dimming a `disabled` attribute gets for free, so the
    // class is the other half of the same sentence.
    expect(description).toHaveAccessibleDescription(copy.selectAPictureFirst)
    expect(description.className).toContain('aria-disabled:opacity-50')

    // And it still does nothing: no picture is selected, so there is nothing
    // to describe.
    await userEvent.click(description)
    expect(screen.queryByRole('textbox', { name: 'Alt text' })).toBeNull()
  })
})

/**
 * The same bytes as a file the project already holds *privately*, uploaded by
 * a surface that may only use public files.
 *
 * The API refuses with a 409 carrying the file it already has — and that file
 * is, by construction, the private one. Everywhere else in the dashboard the
 * answer to that is "use the existing file"; here it is the one answer that
 * cannot be given, because a signed URL in a saved body works until it
 * expires.
 */
describe('a private twin of a picture being uploaded into a body', () => {
  /** `dot.png` is seeded with `fx.pngBytes`; make the stored copy private. */
  function seedPrivateTwin() {
    state.assets[0].visibility = 'private'
  }

  it('refuses it in the picker, offers no way to take it, and inserts nothing', async () => {
    seedPrivateTwin()
    const onChange = open()
    await userEvent.click(await screen.findByRole('button', { name: 'Image' }))
    const dialog = await screen.findByRole('dialog', { name: /Choose an image/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }))

    const upload = await screen.findByRole('dialog', { name: 'Upload files' })
    await userEvent.upload(
      within(upload).getByLabelText(/Add files/),
      new File([fx.pngBytes], 'dot.png', { type: 'image/png' }),
    )
    await userEvent.click(within(upload).getByRole('button', { name: /^Upload/ }))

    // Both halves of the refusal: the API's own sentence, which names the file
    // the project already holds and its visibility, and the rule that says why
    // that stops it being used here.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('This file already exists as Private.')
    expect(alert).toHaveTextContent(copy.privateNotInMarkdown)
    expect(screen.queryByRole('button', { name: /Use existing/ })).toBeNull()
    // The dialog stays open over the sentence rather than closing on a file it
    // never took.
    expect(screen.getByRole('dialog', { name: /Choose an image/ })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('refuses it on a paste, offers no way to take it, and inserts nothing', async () => {
    seedPrivateTwin()
    const onChange = open()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(surface)
    await userEvent.paste(clipboardWith(new File([fx.pngBytes], 'dot.png', { type: 'image/png' })))

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.privateNotInMarkdown)
    expect(screen.queryByRole('button', { name: /Use existing/ })).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})

/**
 * Where a dropped picture goes, asked of the handler directly.
 *
 * jsdom draws nothing, so ProseMirror's own drop handling returns before it
 * ever asks anybody — `posAtCoords` has no layout to read. The rule is still
 * worth pinning, so the view is stood in for and the question is put to the
 * handler: what does it do with the answer it gets?
 */
describe('a picture dropped into the text', () => {
  function stand(posAtCoords: () => { pos: number; inside: number } | null) {
    const dispatched: { selection: { from: number } }[] = []
    const view = {
      state: EditorState.create({ doc: parseMarkdown('One.\n\nTwo.\n') }),
      dispatch: (tr: { selection: { from: number } }) => dispatched.push(tr),
      posAtCoords,
    } as unknown as EditorView
    return { view, dispatched }
  }

  it('remembers where it was dropped, as the selection', async () => {
    const { result } = renderHookWithProviders(() =>
      useImagePaste({ slug: fx.project.slug, editor: null }),
    )
    // Inside the second paragraph, two characters in — a place no caret is.
    const { view, dispatched } = stand(() => ({ pos: 10, inside: 9 }))
    const file = new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })

    expect(result.current.handlers.handleDrop(view, dragWith(file))).toBe(true)
    // A selection rather than a number: the file is seconds away, and a
    // selection is the one form of a position ProseMirror keeps current.
    expect(dispatched).toHaveLength(1)
    expect(dispatched[0].selection.from).toBe(10)
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
  })

  it('leaves the caret alone when the page cannot say where the drop was', async () => {
    const { result } = renderHookWithProviders(() =>
      useImagePaste({ slug: fx.project.slug, editor: null }),
    )
    const { view, dispatched } = stand(() => null)
    const file = new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })

    expect(result.current.handlers.handleDrop(view, dragWith(file))).toBe(true)
    expect(dispatched).toEqual([])
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
  })

  it('takes no notice of a drop carrying no picture', () => {
    const { result } = renderHookWithProviders(() =>
      useImagePaste({ slug: fx.project.slug, editor: null }),
    )
    const { view, dispatched } = stand(() => ({ pos: 10, inside: 9 }))
    const file = new File(['%PDF'], 'brochure.pdf', { type: 'application/pdf' })

    expect(result.current.handlers.handleDrop(view, dragWith(file))).toBe(false)
    expect(dispatched).toEqual([])
  })
})
