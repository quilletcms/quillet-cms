import { describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'

/** The seeded `md` document, and the address the editor opens it at. */
const INTRO = '/p/acme/content/docs/intro?locale=en-US'

/** The one button that says whether anything on this screen is unsaved. */
const saveButton = () => screen.getByRole('button', { name: 'Save' })

/**
 * The whole screen, through the real route.
 *
 * What Expand hides is the aside, and the aside belongs to the document editor
 * rather than to the Markdown one — so a test that mounted the Markdown editor
 * on its own would have nothing to assert the disappearance of.
 */
async function openMarkdownDocument(body?: string) {
  if (body !== undefined) {
    const id = documentId('docs/intro', 'en-US')
    state.documents.set(id, { ...state.documents.get(id)!, content: body })
  }
  const rendered = await renderRoute(INTRO)
  await screen.findByRole('textbox', { name: 'Document content' })
  return rendered
}

describe('the width of a Markdown document', () => {
  it('gives the content the whole width, and puts the aside back', async () => {
    await openMarkdownDocument()
    const expand = await screen.findByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()

    await userEvent.click(expand)
    const collapse = await screen.findByRole('button', { name: 'Collapse' })
    expect(collapse).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('complementary', { name: 'About this document' })).toBeNull()

    await userEvent.click(collapse)
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()
    // A width is not an edit: nothing either toggle does reaches the body, so
    // there is still nothing to save.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('takes the aside out of reach without taking it out of the tree', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))

    // `hidden` is the whole mechanism: it is what takes the column out of the
    // tab order and out of the accessibility tree, and it is why the form
    // inside it is still mounted and still holding what somebody typed. Found
    // through a field rather than by its role, because the role is exactly
    // what it no longer has.
    const title = screen.getByLabelText('Title')
    expect(title.closest('aside')).toHaveAttribute('hidden')
    expect(title).not.toBeVisible()
    expect(screen.queryByRole('complementary', { name: 'About this document' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()

    // And the same fact asked the way somebody with a keyboard asks it: tab
    // all the way round the screen and the hidden column is never a stop. Not
    // reachable by role is what a screen reader sees; not reachable by Tab is
    // what everybody else does, and `hidden` is what makes both true at once.
    const aside = title.closest('aside')!
    document.body.focus()
    for (let step = 0; step < 40; step += 1) {
      await userEvent.tab()
      expect(aside.contains(document.activeElement)).toBe(false)
    }
  })

  it('keeps an unsaved title through Expand and back', async () => {
    // The aside holds a form somebody may be halfway through. Unmounting it
    // would throw the typing away *and* report the document clean, which is
    // the unsaved guard's whole answer — so Expand would quietly discard work.
    await openMarkdownDocument()
    await userEvent.type(await screen.findByLabelText('Title'), ' notes')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))

    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    // Still there while it is out of sight, and still unsaved: a form that had
    // been remounted would have told the editor the metadata was clean again.
    expect(screen.getByLabelText('Title')).toHaveValue('Intro notes')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')

    await userEvent.click(await screen.findByRole('button', { name: 'Collapse' }))
    expect(screen.getByLabelText('Title')).toHaveValue('Intro notes')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('collapses on Escape, and gives focus back to the toggle', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    await userEvent.keyboard('{Escape}')

    const expand = await screen.findByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-pressed', 'false')
    expect(expand).toHaveFocus()
  })

  it('takes the keyboard back from wherever Escape was pressed', async () => {
    // The test above presses `Escape` on the toggle itself, which would keep
    // the focus it already had whether or not anything moved it — and the
    // person collapsing is usually somewhere else on the screen by then.
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    const source = screen.getByRole('tab', { name: 'Source' })
    await userEvent.click(source)
    expect(source).toHaveFocus()

    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Expand' })).toHaveFocus()
  })

  /**
   * `Escape` as it is actually pressed: with the caret in the text.
   *
   * A native event carrying `keyCode: 27`, because that is the number
   * `prosemirror-view`'s `captureKeyDown` reads before calling
   * `preventDefault()` on it — `user-event` sends `0`, so a test written with
   * it cannot tell the shortcut this needs from the region listener that used
   * to be relied on and that the view's own `preventDefault` silences.
   */
  const pressEscapeIn = (element: HTMLElement) =>
    fireEvent.keyDown(element, { key: 'Escape', code: 'Escape', keyCode: 27, charCode: 27 })

  it('collapses when Escape is pressed with the caret in the text', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    const surface = screen.getByRole('textbox', { name: 'Document content' })
    surface.focus()

    pressEscapeIn(surface)

    const expand = await screen.findByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-pressed', 'false')
    expect(expand).toHaveFocus()
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()
  })

  it('leaves Escape alone in the text when there is no width to give back', async () => {
    // The shortcut answers `false` when nothing is expanded, which is what
    // lets the key fall through to whatever else would have had it.
    await openMarkdownDocument()
    const surface = await screen.findByRole('textbox', { name: 'Document content' })
    surface.focus()

    pressEscapeIn(surface)

    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('complementary', { name: 'About this document' })).toBeVisible()
    // And it is not an edit either.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('leaves Escape to whatever is open on top of the editor', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    await userEvent.click(screen.getByRole('button', { name: 'Link' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')

    // One key, one thing: the dialog closes and the width stays, because a
    // width is the bottom of the stack and the dialog is the top of it.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-pressed', 'true')
    // Where focus lands once a dialog closes is that dialog's business; what
    // this pins is that the editor did not reach out and take it.
    expect(screen.getByRole('button', { name: 'Collapse' })).not.toHaveFocus()
  })

  it('ignores Escape pressed outside the editor', async () => {
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))

    // The page bar is the document's, not the body's: `Escape` there is not a
    // sentence about the editor, and the listener never hears it.
    saveButton().focus()
    await userEvent.keyboard('{Escape}')

    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers Preview only in Source, and shows the rendered Markdown alone', async () => {
    await openMarkdownDocument('# Guide\n')
    await userEvent.click(await screen.findByRole('tab', { name: 'Source' }))

    const previewOnly = await screen.findByRole('button', { name: 'Preview only' })
    await userEvent.click(previewOnly)

    expect(previewOnly).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: 'Preview' })).toBeVisible()
    // The source pane is gone, not merely narrow: "alone" is the point.
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
    // And taking a pane away is not an edit either — the body is untouched.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not offer Preview only in Visual, where the surface is the preview', async () => {
    await openMarkdownDocument()
    await screen.findByRole('tab', { name: 'Visual' })
    expect(screen.queryByRole('button', { name: 'Preview only' })).toBeNull()
  })

  it('forgets both when the document is left', async () => {
    // Per session, not stored (§3.3): a width is about the screen somebody is
    // looking at now, not a preference about a document.
    await openMarkdownDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand' }))
    cleanup()
    await openMarkdownDocument()
    expect(await screen.findByRole('button', { name: 'Expand' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})
