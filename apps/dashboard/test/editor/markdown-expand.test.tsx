import { describe, expect, it } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'

/** The seeded `md` document, and the address the editor opens it at. */
const INTRO = '/p/acme/content/docs/intro?locale=en-US'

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

  it('offers Preview only in Source, and shows the rendered Markdown alone', async () => {
    await openMarkdownDocument('# Guide\n')
    await userEvent.click(await screen.findByRole('tab', { name: 'Source' }))

    const previewOnly = await screen.findByRole('button', { name: 'Preview only' })
    await userEvent.click(previewOnly)

    expect(previewOnly).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: 'Preview' })).toBeVisible()
    // The source pane is gone, not merely narrow: "alone" is the point.
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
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
