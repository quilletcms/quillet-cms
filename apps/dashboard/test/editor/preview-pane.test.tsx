import { describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

/**
 * A page component (`landing-page`) and its one instance, `pages/about` —
 * seeded locally rather than in `state.ts` (WATCH OUT): several suites assert
 * exact rows, options or counts off the global seed, and a sixth document
 * would throw those off.
 *
 * A `headline` field so the redraw test has something to type into, and an
 * `seo` group carrying `role: "seo"` so the SEO-cards test has something to
 * find — `readSeo` reads the role, not the property name (Task 5).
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

describe('the live pane', () => {
  it('opens for a page', async () => {
    seedPage()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    expect(await screen.findByTitle('Preview')).toBeInTheDocument()
  })

  it('is closed by default for an ordinary instance', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
    await screen.findByRole('button', { name: 'Preview' })
    expect(screen.queryByTitle('Preview')).toBeNull()
  })

  it('is offered for any document with a component', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)
    // Offered, closed: the renderer does not care, so withholding it would be
    // a line drawn for no reason (design §7.2).
    expect(await screen.findByRole('button', { name: 'Preview' })).toBeInTheDocument()
    expect(screen.queryByTitle('Preview')).toBeNull()
  })

  it('opens the pane when the button is pressed, for an ordinary instance too', async () => {
    const user = userEvent.setup()
    await renderRoute(`/p/${fx.project.slug}/content/landing/hero`)

    await user.click(await screen.findByRole('button', { name: 'Preview' }))
    expect(await screen.findByTitle('Preview')).toBeInTheDocument()
  })

  it('redraws as the form is typed in', async () => {
    seedPage()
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
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement

    await waitFor(() => {
      expect(frame.contentDocument?.body.textContent).toContain('example.com/pages/about')
    })
  })

  it('remembers a closed pane, and does not reopen it on a later visit', async () => {
    seedPage()
    const user = userEvent.setup()
    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    await screen.findByTitle('Preview')

    await user.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.queryByTitle('Preview')).toBeNull()
    cleanup()

    await renderRoute(`/p/${fx.project.slug}/content/pages/about`)
    expect(screen.queryByTitle('Preview')).toBeNull()
  })
})
