import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'

const path = (key: string) => `/p/${fx.project.slug}/content/${key}`

/**
 * A schema document opened the ordinary way is still a component (§3.1).
 *
 * A link rather than a redirect: the metadata, the history and the publish
 * controls are all on this screen, and a hand-written body is exactly what the
 * JSON view is for — so the editor opens and says where the form is.
 */
describe('a component opened as a document', () => {
  it('says what it is and offers the builder', async () => {
    await renderRoute(path('_schemas/hero'))

    expect(await screen.findByText('This document is a component.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open it in the builder.' })).toHaveAttribute(
      'href',
      expect.stringContaining('/p/acme/components/hero'),
    )
  })

  it('says nothing of the kind over an ordinary document', async () => {
    await renderRoute(path('landing/spring'))

    // The editor, and no builder line: `landing/spring` is an *instance*, and
    // the builder has nothing to say about a body.
    await screen.findByLabelText('Title')
    expect(screen.queryByText('This document is a component.')).toBeNull()
  })

  it('says nothing over a folder’s own settings either', async () => {
    await renderRoute(path('landing/_index'))

    expect(await screen.findByText(/Folder settings\./)).toBeInTheDocument()
    expect(screen.queryByText('This document is a component.')).toBeNull()
  })
})
