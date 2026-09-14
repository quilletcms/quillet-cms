import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'
const path = `/p/${fx.project.slug}/components`
const newPath = `${path}/new`

/**
 * The one door to a new component (§3.1).
 *
 * This file used to drive a dialog that asked for a name and wrote an empty
 * component on the spot. That dialog is gone: the spec names the
 * `/components/new` route, and the route is the better door — somebody builds
 * the whole shape and then decides. What the dialog's tests proved is proved
 * here or beside the screen that now owns it:
 *
 * - *it creates and opens the builder* → `test/builder/save.test.tsx`,
 *   "creates the component on the first save of a new one", which asserts the
 *   written body and the document's title as well as the address.
 * - *it refuses a name the environment already holds, before the request* →
 *   `test/builder/settings.test.tsx` for the sentence, and
 *   `test/builder/save.test.tsx`, "refuses to save under a name this
 *   environment already holds", for the stop — which the dialog's version
 *   could not check, because the dialog was never the screen that could
 *   overwrite a component.
 * - *the grammar and the reserved names* → `test/builder/settings.test.tsx`,
 *   "refuses a name the environment already holds, and one outside the
 *   grammar", over all three refusals.
 * - *the empty state offers the first one* and *the server's casing refusal
 *   lands under the same box* are below, against the route.
 */
describe('the door to a new component', () => {
  it('offers the first one from the empty state', async () => {
    for (const [id, document] of state.documents) {
      if (document.key.startsWith('_schemas/')) state.documents.delete(id)
    }
    const user = userEvent.setup()
    await renderRoute(path)

    await screen.findByText('No components yet')
    // Task 4: the single "New component" link became a menu of two, Component
    // and Page — the second seeded (below).
    await user.click(screen.getByRole('button', { name: 'New' }))
    // A link, because it goes to an address: the builder route is somewhere a
    // person can be sent back to, which is the whole of §3.1's reason for it.
    expect(screen.getByRole('menuitem', { name: 'Component' })).toHaveAttribute(
      'href',
      expect.stringContaining(newPath),
    )
  })

  it('leads from the library to the builder on nothing', async () => {
    const user = userEvent.setup()
    const { router } = await renderRoute(path)

    await user.click(await screen.findByRole('button', { name: 'New' }))
    await user.click(screen.getByRole('menuitem', { name: 'Component' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(newPath))
    // Enabled and focused, which is the difference between this screen and the
    // one that edits a component that exists.
    expect(await screen.findByLabelText('Name')).toBeEnabled()
  })

  it('opens the seeded builder from the Page entry', async () => {
    const user = userEvent.setup()
    const { router } = await renderRoute(path)

    await user.click(await screen.findByRole('button', { name: 'New' }))
    await user.click(screen.getByRole('menuitem', { name: 'Page' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(newPath))
    expect(router.state.location.search).toMatchObject({ kind: 'page' })
    // The seed opens on the Builder tab, already holding the SEO group —
    // collapsed like any other row (§3.3), and never a blocked Save.
    expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('listitem', { name: /^seo,/ })).toBeInTheDocument()
    // No blocks yet: the notice says so, and does not block Save.
    expect(screen.getByText(/no blocks/)).toBeInTheDocument()
    // The seeded SEO group must not be reported missing — a builder that
    // stripped `x-quillet.role` on save used to say this on every page, right
    // beside the five fields it was claiming were not there.
    expect(screen.queryByText(/no SEO fields/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('puts the server’s casing refusal under the Name box', async () => {
    const COLLIDES = 'A component called `faqItem` already generates this type name.'
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { key: COLLIDES },
          },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    await renderRoute(newPath)

    // The casing rule is deliberately the API's: only the server knows that
    // `faq-item` and `faqItem` generate the same interface (§3.9).
    await user.type(await screen.findByLabelText('Name'), 'faq-item')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(COLLIDES)).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true')
    // Placed, so there is nothing left for the banner to say.
    expect(screen.queryByText('Could not save this component')).toBeNull()
  })
})
