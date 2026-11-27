import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type DocumentView, type PublishImpactView } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, setBodies, state } from '../msw/state'
import { renderWithRouter } from '../render'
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
async function controls(
  overrides: Partial<Parameters<typeof PublishControls>[0]> = {},
  path = '/p/acme/content',
) {
  const onPublish = vi.fn(async () => {})
  const document = overrides.document ?? HERO()
  state.documents.set(documentId(document.key, document.locale), document)
  // Through a router, because the summary's affected entries are links: an
  // `href` is something only a router can build, and the environment rides in
  // the address rather than in a prop.
  const utils = await renderWithRouter(
    <PublishControls
      slug="acme"
      env="main"
      document={document}
      dirty={false}
      onPublish={onPublish}
      onUnpublish={vi.fn()}
      {...overrides}
    />,
    path,
  )
  return { ...utils, onPublish }
}

async function openDialog() {
  await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
  return screen.findByRole('dialog', { name: 'Publish this document?' })
}

describe('the publish confirmation', () => {
  it('asks before publishing, and publishes on confirm', async () => {
    const { onPublish } = await controls()
    const dialog = await openDialog()
    expect(onPublish).not.toHaveBeenCalled()
    expect(await within(dialog).findByText('Version 2 goes live for readers.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(onPublish).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('waits for the answer before offering the button', async () => {
    server.use(http.get(IMPACT, async () => delay('infinite')))
    await controls()
    const dialog = await openDialog()
    expect(within(dialog).getByText('Checking what this changes…')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled()
  })

  it('lists the live documents the publish updates, and the locales served by fallback', async () => {
    // `json`, because only a structured body can hold a reference: the seed's
    // `docs/intro` is Markdown, and Markdown points at nothing. The live version
    // with it, because the summary asks what readers are served.
    setBodies('docs/intro', 'en-US', { hero: { $ref: 'landing/hero' } })
    await controls()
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

  it('links each affected document so it can be opened separately, in this environment', async () => {
    setBodies('docs/intro', 'en-US', { hero: { $ref: 'landing/hero' } })
    await controls({}, '/p/acme/content?env=staging')
    const dialog = await openDialog()

    const link = await within(dialog).findByRole('link', { name: 'docs/intro (en-US)' })
    // A new tab, so the draft underneath is never discarded to go and look.
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener')
    const href = link.getAttribute('href') ?? ''
    expect(href.startsWith('/p/acme/content/docs/intro?')).toBe(true)
    // The environment the person is in survives, and so does the folder the
    // tree is showing.
    expect(href).toContain('env=staging')
    expect(href).toContain('locale=en-US')
    expect(href).toContain('prefix=docs%2F')
  })

  it('counts what it did not list', async () => {
    const affects = Array.from({ length: 60 }, (_, at) => ({
      key: `pages/p${String(at).padStart(2, '0')}`,
      locale: 'en-US',
    }))
    server.use(http.get(IMPACT, () => HttpResponse.json(fx.publishImpact({ affects }))))
    await controls()
    const dialog = await openDialog()

    expect(await within(dialog).findByText('and 10 more')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('link')).toHaveLength(50)
    // The sentence the list answers is announced with it.
    const announced = within(dialog)
      .getAllByRole('status')
      .map((region) => region.textContent ?? '')
      .join(' ')
    expect(announced).toContain('It also updates 60 live documents that use this one:')
  })

  it('says where the list stops when the API stopped first', async () => {
    const affects = Array.from({ length: 200 }, (_, at) => ({
      key: `pages/p${String(at).padStart(3, '0')}`,
      locale: 'en-US',
    }))
    server.use(
      http.get(IMPACT, () =>
        HttpResponse.json(fx.publishImpact({ affects, affectsTruncated: true })),
      ),
    )
    await controls()
    const dialog = await openDialog()

    expect(
      await within(dialog).findByText(
        'Showing the first 50. The list stops at 200 documents per level, two levels deep, so there may be more.',
      ),
    ).toBeInTheDocument()
  })

  it('points a blocker at the document it is about', async () => {
    server.use(
      http.get(IMPACT, () =>
        HttpResponse.json(
          fx.publishImpact({
            problems: { 'content.hero': 'Publish "components/hero" first.' },
            blockers: [
              {
                path: 'content.hero',
                message: 'Publish "components/hero" first.',
                target: 'components/hero',
              },
            ],
          }),
        ),
      ),
    )
    await controls()
    const dialog = await openDialog()

    expect(
      await within(dialog).findByText('hero: Publish "components/hero" first.'),
    ).toBeInTheDocument()
    const link = within(dialog).getByRole('link', { name: 'Open components/hero' })
    expect(link.getAttribute('href') ?? '').toContain('/p/acme/content/components/hero')
  })

  it('keeps Publish unavailable when a refresh fails over a summary it already had', async () => {
    let broken = false
    server.use(
      http.get(IMPACT, () =>
        broken
          ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
          : undefined,
      ),
    )
    await controls()
    const first = await openDialog()
    await within(first).findByText('Version 2 goes live for readers.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Reopened after the API went down: the cached answer is still on screen,
    // and it is no longer something a publish may be confirmed over.
    broken = true
    const again = await openDialog()
    expect(await within(again).findByRole('alert')).toHaveTextContent('Broke.')
    expect(within(again).getByRole('button', { name: 'Publish' })).toBeDisabled()
  })

  it('says when the live version is already this one', async () => {
    await controls({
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
    const { onPublish } = await controls()
    const dialog = await openDialog()
    expect(await within(dialog).findByText('Publishing would be refused:')).toBeInTheDocument()
    // `pathLedMessage` drops the `content.` every body path is keyed with: on a
    // screen with no form, the body is the only thing a path could be into.
    expect(within(dialog).getByText('hero: Publish "components/hero" first.')).toBeInTheDocument()
    // And announced rather than merely printed: why the button is unavailable
    // is the one thing somebody who cannot see it go grey has to be told.
    const announced = within(dialog)
      .getAllByRole('status')
      .map((region) => region.textContent ?? '')
      .join(' ')
    expect(announced).toContain('Publishing would be refused:')
    expect(announced).toContain('hero: Publish "components/hero" first.')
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
    await controls()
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
    await controls()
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
    await controls({ onPublish, publishError: 'This needs the editor role.' })
    const dialog = await openDialog()
    await within(dialog).findByText('Version 2 goes live for readers.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('takes a title, a notice and leaves out the fallback sentence when asked', async () => {
    server.use(
      http.get(IMPACT, () => HttpResponse.json(fx.publishImpact({ fallbackLocales: ['de-DE'] }))),
    )
    await controls({
      publishTitle: 'Publish this data lake?',
      publishNotice: <p>N</p>,
      publishFallbacks: false,
    })
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    const dialog = await screen.findByRole('dialog', { name: 'Publish this data lake?' })
    expect(within(dialog).getByRole('heading', { name: 'Publish this data lake?' })).toBeVisible()
    await within(dialog).findByText('Version 2 goes live for readers.')
    const announced = within(dialog)
      .getAllByRole('status')
      .map((region) => region.textContent ?? '')
    expect(announced).toContain('N')
    expect(within(dialog).queryByText(/Readers in de-DE/)).toBeNull()
  })

  it('still refuses to open while there are unsaved edits', async () => {
    await controls({ dirty: true })
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
