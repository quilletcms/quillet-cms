import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type DocumentView, type PublishImpactView } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderWithProviders } from '../render'
import { PublishControls } from '@/components/versions/publish-controls'

const IMPACT = '/api/v1/projects/:project/envs/:env/publish-impact/*'

/** The document the controls are about: saved at v2, with v1 live. */
const HERO = (): DocumentView =>
  fx.documentView({ key: 'landing/hero', version: 2, publishedVersion: 1 })

/**
 * The controls with a document the API double agrees about.
 *
 * The summary is read from the API rather than from the prop — that is the
 * whole point of it — so the row the handlers answer from has to be the same
 * document. In the app they are one document read twice; here the seed has to
 * be told.
 */
function controls(overrides: Partial<Parameters<typeof PublishControls>[0]> = {}) {
  const onPublish = vi.fn(async () => {})
  const document = overrides.document ?? HERO()
  state.documents.set(documentId(document.key, document.locale), document)
  const utils = renderWithProviders(
    <PublishControls
      slug="acme"
      env="main"
      document={document}
      dirty={false}
      onPublish={onPublish}
      onUnpublish={vi.fn()}
      {...overrides}
    />,
  )
  return { ...utils, onPublish }
}

async function openDialog() {
  await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
  return screen.findByRole('dialog', { name: 'Publish this document?' })
}

describe('the publish confirmation', () => {
  it('asks before publishing, and publishes on confirm', async () => {
    const { onPublish } = controls()
    const dialog = await openDialog()
    expect(onPublish).not.toHaveBeenCalled()
    expect(await within(dialog).findByText('Version 2 goes live for readers.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(onPublish).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('waits for the answer before offering the button', async () => {
    server.use(http.get(IMPACT, async () => delay('infinite')))
    controls()
    const dialog = await openDialog()
    expect(within(dialog).getByText('Checking what this changes…')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
  })

  it('lists the live documents the publish updates, and the locales served by fallback', async () => {
    const intro = state.documents.get(documentId('docs/intro', 'en-US'))!
    state.documents.set(
      documentId('docs/intro', 'en-US'),
      // `json`, because only a structured body can hold a reference: the seed's
      // `docs/intro` is Markdown, and Markdown points at nothing.
      fx.documentView({ ...intro, type: 'json', content: { hero: { $ref: 'landing/hero' } } }),
    )
    controls()
    const dialog = await openDialog()
    expect(
      await within(dialog).findByText('It also updates 1 live document that uses this one:'),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('docs/intro (en-US)')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'Readers in de-DE get this version too: that locale has no published translation of its own.',
      ),
    ).toBeInTheDocument()
  })

  it('says when the live version is already this one', async () => {
    controls({
      document: fx.documentView({ key: 'landing/hero', version: 2, publishedVersion: 2 }),
    })
    const dialog = await openDialog()
    expect(
      await within(dialog).findByText(
        'Version 2 is already live. Publishing again changes nothing.',
      ),
    ).toBeInTheDocument()
  })

  it('refuses when the API says the publish would be refused, and says why', async () => {
    const view: PublishImpactView = {
      key: 'landing/hero',
      locale: 'en-US',
      version: 2,
      status: 'published',
      affects: [],
      affectsLimit: 200,
      affectsDepth: 2,
      fallbackLocales: [],
      problems: { 'content.hero': 'Publish "components/hero" first.' },
      blockers: [
        {
          path: 'content.hero',
          message: 'Publish "components/hero" first.',
          target: 'components/hero',
        },
      ],
    }
    server.use(http.get(IMPACT, () => HttpResponse.json(view)))
    const { onPublish } = controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByText('Publishing would be refused:')).toBeInTheDocument()
    // `pathLedMessage` drops the `content.` every body path is keyed with: on a
    // screen with no form, the body is the only thing a path could be into.
    expect(within(dialog).getByText('hero: Publish "components/hero" first.')).toBeInTheDocument()
    const confirm = within(dialog).getByRole('button', { name: 'Publish' })
    expect(confirm).toBeDisabled()
    await userEvent.click(confirm)
    expect(onPublish).not.toHaveBeenCalled()
  })

  it('shows a failure to read the summary inside the dialog, and tries again', async () => {
    let broken = true
    server.use(
      http.get(IMPACT, () =>
        broken
          ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
          : undefined,
      ),
    )
    controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Broke.')
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
    broken = false
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByText('Version 2 goes live for readers.')).toBeInTheDocument()
  })

  it('tells a viewer why there is no summary, and leaves the button shut', async () => {
    // Reading what a publish would change *is* the publish's own work, so the
    // route needs `content:publish` — the editor role for a person. A viewer
    // opening the dialog gets the refusal in it and no way past.
    state.role = 'viewer'
    controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
  })

  it('keeps the dialog open and shows why when the publish itself fails', async () => {
    const onPublish = vi.fn(async () => {
      throw new Error('refused')
    })
    controls({ onPublish, publishError: 'This needs the editor role.' })
    const dialog = await openDialog()
    await within(dialog).findByText('Version 2 goes live for readers.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('still refuses to open while there are unsaved edits', async () => {
    controls({ dirty: true })
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
