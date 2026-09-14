import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'
import { builderPath } from './world'

/**
 * A page component with a plain field and neither an SEO group nor a block
 * list — the state Step 7's notice exists for. Seeded locally rather than in
 * `state.ts` (WATCH OUT): several suites assert exact schema listings off the
 * global seed, and a sixth document would throw those counts off.
 */
function seedBarePage() {
  state.documents.set(
    documentId('_schemas/bare-page', 'en-US'),
    fx.documentView({
      key: '_schemas/bare-page',
      title: null,
      content: {
        type: 'object',
        title: 'Bare page',
        properties: { title: { type: 'string' } },
        additionalProperties: false,
        'x-quillet': { page: true, order: ['title'] },
      },
    }),
  )
}

describe('the builder’s notice for an incomplete page component', () => {
  it('says a page component has no SEO fields yet, and no blocks', async () => {
    seedBarePage()
    await renderRoute(builderPath('bare-page'))

    expect(await screen.findByText(/no SEO fields/)).toBeInTheDocument()
    expect(screen.getByText(/no blocks/)).toBeInTheDocument()
  })

  it('says nothing of the sort about an ordinary component', async () => {
    await renderRoute(builderPath('hero'))

    await screen.findByLabelText('Title')
    expect(screen.queryByText(/no SEO fields/)).toBeNull()
  })

  it('does not stop the component being saved', async () => {
    seedBarePage()
    await renderRoute(builderPath('bare-page'))

    await screen.findByText(/no SEO fields/)
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })
})
