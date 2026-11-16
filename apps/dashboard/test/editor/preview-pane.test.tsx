import { describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'
import { previewStorageKey } from '@/components/editor/use-preview-choice'

/**
 * A page component (`landing-page`) and its one instance, `pages/about` —
 * seeded locally rather than in `state.ts` (WATCH OUT): several suites assert
 * exact rows, options or counts off the global seed, and a sixth document
 * would throw those off.
 *
 * A `headline` field so the redraw test has something to type into, and an
 * `seo` group carrying `role: "seo"` so the SEO-cards test has something to
 * find — `readSeo` reads the role, not the property name.
 */
function seedPage() {
  state.documents.set(
    documentId('_schemas/landing-page', 'en-US'),
    fx.documentView({
      key: '_schemas/landing-page',
      title: null,
      content: {
        type: 'object',
        title: 'Landing page',
        properties: {
          headline: { type: 'string', 'x-quillet': { label: 'Headline' } },
          seo: {
            type: 'object',
            'x-quillet': { role: 'seo' },
            properties: { title: { type: 'string' } },
          },
        },
        required: ['headline'],
        additionalProperties: false,
        'x-quillet': { page: true, order: ['headline', 'seo'] },
      },
    }),
  )
  state.documents.set(
    documentId('pages/about', 'en-US'),
    fx.documentView({
      key: 'pages/about',
      title: 'About',
      schema: 'landing-page',
      content: { headline: 'About us', seo: {} },
      preview: 'About us',
    }),
  )
}

/**
 * The content preview's switch, in the page bar's Preview menu (spec §5.3):
 * opens the menu and hands back the item, pressed or not.
 */
async function contentPreviewItem(user = userEvent.setup()) {
  await user.click(await screen.findByRole('button', { name: 'Preview' }))
  const menu = await screen.findByRole('menu')
  return within(menu).getByRole('menuitemcheckbox', { name: 'Content preview' })
}

/** The pane as somebody who asked for it left it: open on `pages/about`. */
function paneOpen() {
  window.localStorage.setItem(previewStorageKey(fx.project.slug, 'main', 'pages/about'), 'open')
}

describe('the live pane', () => {
  it('is closed by default for a page too, and closes from the pane itself', async () => {
    seedPage()
    const user = userEvent.setup()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    // Half the editor is not taken until somebody asks for it.
    const item = await contentPreviewItem(user)
    expect(item).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByTitle('Preview')).toBeNull()

    await user.click(item)
    expect(await screen.findByTitle('Preview')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close preview' }))
    expect(screen.queryByTitle('Preview')).toBeNull()
  })

  it('is closed by default for an ordinary instance', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
    expect(await contentPreviewItem()).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByTitle('Preview')).toBeNull()
  })

  it('is offered for any document with a component', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
    // Offered, closed: the renderer does not care, so withholding it would be
    // a line drawn for no reason (design §7.2).
    expect(await contentPreviewItem()).toBeInTheDocument()
    expect(screen.queryByTitle('Preview')).toBeNull()
  })

  it('opens the pane when the button is pressed, for an ordinary instance too', async () => {
    const user = userEvent.setup()
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)

    await user.click(await contentPreviewItem(user))
    expect(await screen.findByTitle('Preview')).toBeInTheDocument()
  })

  it('redraws as the form is typed in', async () => {
    seedPage()
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    const field = await screen.findByLabelText('Headline')

    await userEvent.clear(field)
    await userEvent.type(field, 'Brand new')

    await waitFor(() => {
      expect(frame.contentDocument?.body.textContent).toContain('Brand new')
    })
  })

  it('draws the SEO cards above the page', async () => {
    seedPage()
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement

    await waitFor(() => {
      expect(frame.contentDocument?.body.textContent).toContain('example.com/pages/about')
    })
  })

  it('draws exactly one heading for a page with several plain string fields', async () => {
    // C2: this pane used to give each top-level field its own `RenderedPreview`
    // call, behind a memo boundary that reset `rolesIn`'s heading rule per
    // field — three plain strings in a row drew three `h1`s here while the
    // builder's Preview tab, calling `RenderedPreview` once, drew one. The
    // fix moved the memoisation inside `render.tsx`'s own `Fields`, so both
    // draw through the identical path now.
    state.documents.set(
      documentId('_schemas/landing-page', 'en-US'),
      fx.documentView({
        key: '_schemas/landing-page',
        title: null,
        content: {
          type: 'object',
          title: 'Landing page',
          properties: {
            one: { type: 'string' },
            two: { type: 'string' },
            three: { type: 'string' },
          },
          required: ['one'],
          additionalProperties: false,
          'x-quillet': { page: true, order: ['one', 'two', 'three'] },
        },
      }),
    )
    state.documents.set(
      documentId('pages/about', 'en-US'),
      fx.documentView({
        key: 'pages/about',
        title: 'About',
        schema: 'landing-page',
        content: { one: 'One', two: 'Two', three: 'Three' },
        preview: 'One',
      }),
    )
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement

    await waitFor(() => {
      expect(frame.contentDocument?.querySelectorAll('h1')).toHaveLength(1)
    })
    expect(frame.contentDocument?.querySelector('h1')?.textContent).toBe('One')
  })

  it('remembers a closed pane, and does not reopen it on a later visit', async () => {
    seedPage()
    const user = userEvent.setup()
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    await screen.findByTitle('Preview')

    const item = await contentPreviewItem(user)
    expect(item).toHaveAttribute('aria-checked', 'true')
    await user.click(item)
    expect(screen.queryByTitle('Preview')).toBeNull()
    cleanup()

    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    // Still closed after the reload, and the switch says so.
    expect(await contentPreviewItem(user)).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByTitle('Preview')).toBeNull()
  })
})

/**
 * A page with two blocks — `landing-page` re-shaped with `blocks` rather than
 * `headline` — for the click-through: each direction needs a block
 * on screen at both ends, which `seedPage`'s single field has nothing of.
 * Seeded locally, same reason as `seedPage` (WATCH OUT above).
 */
function seedPageWithBlocks() {
  state.documents.set(
    documentId('_schemas/landing-page', 'en-US'),
    fx.documentView({ key: '_schemas/landing-page', title: null, content: fx.landingPageSchema }),
  )
  state.documents.set(
    documentId('pages/about', 'en-US'),
    fx.documentView({
      key: 'pages/about',
      title: 'About',
      schema: 'landing-page',
      content: {
        title: 'About',
        seo: {},
        blocks: [
          { _component: 'hero', title: 'Spring sale' },
          { _component: 'cta', label: 'Buy now' },
        ],
      },
      preview: 'About',
    }),
  )
}

describe('the click-through', () => {
  it('clicking a block in the preview scrolls the form to it and highlights it', async () => {
    const scrollIntoView = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(() => {})
    seedPageWithBlocks()
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    await waitFor(() => {
      expect(frame.contentDocument?.querySelectorAll('.qp-block')).toHaveLength(2)
    })
    // The second block's row — `cta`, "block 2 of 2" — is the one a click on
    // the *second* `.qp-block` (`data-block="blocks:1"`) should point the
    // form at.
    const row = screen.getByRole('group', { name: /block 2 of 2/ })

    const previewBlocks = frame.contentDocument!.querySelectorAll('.qp-block')
    fireEvent.click(previewBlocks[1]!)

    await waitFor(() => {
      expect(row.className).toContain('ring-2')
    })
    expect(scrollIntoView).toHaveBeenCalled()
    scrollIntoView.mockRestore()
  })

  it('hovering a block on the form outlines it in the preview', async () => {
    seedPageWithBlocks()
    paneOpen()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    await waitFor(() => {
      expect(frame.contentDocument?.querySelectorAll('.qp-block')).toHaveLength(2)
    })
    const firstRow = screen.getByRole('group', { name: /block 1 of 2/ })

    fireEvent.mouseEnter(firstRow)

    await waitFor(() => {
      const active = frame.contentDocument!.querySelector('[data-block="blocks:0"]')
      expect(active).toHaveClass('qp-block-active')
    })
    expect(frame.contentDocument!.querySelector('[data-block="blocks:1"]')).not.toHaveClass(
      'qp-block-active',
    )

    fireEvent.mouseLeave(firstRow)

    await waitFor(() => {
      const noLongerActive = frame.contentDocument!.querySelector('[data-block="blocks:0"]')
      expect(noLongerActive).not.toHaveClass('qp-block-active')
    })
  })
})
