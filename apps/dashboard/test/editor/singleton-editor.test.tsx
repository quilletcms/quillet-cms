import { beforeEach, describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'
const SCHEMAS = '/api/v1/projects/:project/envs/:env/schemas'

/** The one instance of `settings`, which the seed deliberately leaves out. */
beforeEach(() => {
  state.documents.set(
    documentId('_singletons/settings', 'en-US'),
    fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
  )
})

describe('a singleton in the editor', () => {
  it('says a singleton is bound to its component, with no select', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/_singletons/settings?locale=en-US`)

    expect(await screen.findByLabelText('siteName')).toHaveValue('Acme')
    expect(screen.queryByRole('combobox', { name: 'Schema' })).toBeNull()
    // Named by its title, as every other screen names a component.
    expect(
      await screen.findByText('This is the one instance of the Settings component.'),
    ).toBeInTheDocument()
  })

  // The component is named by its title, and the title arrives with the
  // library's listing. Said before that lands, the sentence would read
  // "the settings component" and then change to "the Settings component" under
  // whoever was reading it — so it waits instead.
  it('waits for the library before it names the component', async () => {
    const listing = gate()
    server.use(
      http.get(SCHEMAS, async () => {
        await listing.held
        return undefined
      }),
    )
    await renderRoute(`/p/${fx.project.slug}/content/_singletons/settings?locale=en-US`)

    expect(await screen.findByLabelText('siteName')).toHaveValue('Acme')
    expect(screen.queryByText(/one instance of the/)).toBeNull()

    listing.release()
    expect(
      await screen.findByText('This is the one instance of the Settings component.'),
    ).toBeInTheDocument()
  })

  it('opens on the form view, because the binding is implicit', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/_singletons/settings?locale=en-US`)

    expect(await screen.findByRole('tab', { name: 'Form' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('translates like any document', async () => {
    await renderRoute(`/p/${fx.project.slug}/content/_singletons/settings?locale=de-DE`)

    expect(
      await screen.findByText('This document has no de-DE translation yet.'),
    ).toBeInTheDocument()
  })

  it('shows the API’s refusal of a second instance under the Schema select', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: {
              schema: '`settings` is a singleton; its one instance is `_singletons/settings`.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute(`/p/${fx.project.slug}/content/landing/spring?locale=en-US`)

    await userEvent.click(await screen.findByRole('combobox', { name: 'Schema' }))
    // By its title, which is what every other screen calls it: this select
    // binds a document to a component and was the one control still naming one
    // by its key.
    await userEvent.click(await screen.findByRole('option', { name: 'Settings' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByText(
        '`settings` is a singleton; its one instance is `_singletons/settings`.',
      ),
    ).toBeInTheDocument()
  })
})
