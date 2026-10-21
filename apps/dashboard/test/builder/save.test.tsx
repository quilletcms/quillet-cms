import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'
import { statusPill } from '../routes/status-pill'
import { builderPath, give, HERO } from './world'

const bodyOf = (name: string) =>
  state.documents.get(`_schemas/${name}@en-US`)!.content as Record<string, unknown>

describe('saving a component', () => {
  it('saves what the builder holds as the component’s body', async () => {
    const user = userEvent.setup()
    await renderRoute(builderPath('cta'))
    await screen.findByRole('list', { name: 'Fields' })

    await user.click(screen.getByRole('button', { name: 'Add field' }))
    const row = within(screen.getByRole('list', { name: 'Fields' }))
      .getAllByRole('listitem')
      .at(-1)!
    await user.type(within(row).getByLabelText('Name'), 'note')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      const body = bodyOf('cta')
      expect((body.properties as Record<string, unknown>).note).toEqual({ type: 'string' })
      expect((body['x-quillet'] as { order: string[] }).order).toContain('note')
    })
  })

  it('keeps a reorder, which the content hash cannot see as a change', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    const handle = await screen.findByRole('button', { name: 'Move image' })
    handle.focus()
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      // The order is written into `x-quillet.order` precisely because the hash
      // canonicalises objects by sorted key: a reorder in key position would
      // hash equal to the head and be dropped as a no-op (§2.2).
      expect((bodyOf('hero')['x-quillet'] as { order: string[] }).order).toEqual([
        'image',
        'headline',
        'cta',
        'sku',
      ])
    })
  })

  it('creates the component on the first save of a new one', async () => {
    const user = userEvent.setup()
    const { router } = await renderRoute(`/p/${fx.project.slug}/components/new`)

    await user.type(await screen.findByLabelText('Name'), 'faq')
    await user.type(screen.getByLabelText('Title'), 'FAQ')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/faq`),
    )
    // In the project's default locale: a component is not translated content,
    // and the API reads the default locale's copy as the one in force.
    expect(state.documents.has('_schemas/faq@en-US')).toBe(true)
    // The smallest component the API will take: no `x-quillet` at all, because
    // an empty `order` is a 422 ("List at least one field.").
    expect(bodyOf('faq')).toEqual({
      type: 'object',
      title: 'FAQ',
      properties: {},
      additionalProperties: false,
    })
    // The document's title *is* the component's title (§2.1).
    expect(state.documents.get('_schemas/faq@en-US')!.title).toBe('FAQ')
  })

  it('refuses to save under a name this environment already holds', async () => {
    const sent: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') sent.push(request.url)
    })
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(`/p/${fx.project.slug}/components/new`)

    await user.type(await screen.findByLabelText('Name'), 'hero')

    // The screen already says the name is taken; Save has to mean it. `PUT` is
    // an upsert with no precondition a create can send, so a Save that went
    // through would replace `hero`'s whole schema with this empty one.
    const save = screen.getByRole('button', { name: 'Save' })
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'))
    await user.click(save)

    expect(sent).toEqual([])
    expect(bodyOf('hero')).toEqual(HERO)
  })

  it('sends nothing while there is nothing to save', async () => {
    const sent: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') sent.push(request.url)
    })
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    const save = await screen.findByRole('button', { name: 'Save' })
    expect(save).toHaveAttribute('aria-disabled', 'true')
    await user.click(save)

    expect(sent).toEqual([])
  })

  it('warns before leaving with unsaved changes', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    // The sidebar's own link, not the breadcrumb's: both lead to the library.
    const nav = screen.getByRole('navigation', { name: 'Project sections' })
    await user.click(within(nav).getByRole('link', { name: 'Components' }))

    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' })
    // Named, so the dialog is about a thing rather than about "changes".
    expect(within(dialog).getByText('_schemas/hero')).toBeInTheDocument()
  })

  it('says so once a save has landed, and goes quiet again', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true'),
    )
  })

  it('publishes the component through the same controls a document has', async () => {
    const user = userEvent.setup()
    await renderRoute(builderPath('cta'))

    await user.click(await screen.findByRole('button', { name: 'Publish' }))
    // Two steps now: the top bar asks, and the confirmation is where it is
    // agreed to (feature review F1).
    const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
    const confirm = within(dialog).getByRole('button', { name: 'Publish' })
    await waitFor(() => expect(confirm).toBeEnabled())
    await user.click(confirm)

    await waitFor(() => expect(statusPill()).toHaveTextContent('Published'))
  })

  // The builder used to answer a refused publish with a page-level banner, and
  // the banner sat *behind* the confirmation that asked for it: a modal marks
  // everything behind it aria-hidden, so it was a message nobody could read and
  // one that outlived the question. Same rule as the document editor's
  // (`test/routes/document-versions.test.tsx`).
  it('keeps a refused publish in front of the person who asked for it', async () => {
    // The publish alone is refused. Taking the role away would refuse
    // `publish-impact` too — it needs `content:publish`, as the publish does —
    // and the confirm button would never become pressable.
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/publish', () =>
        HttpResponse.json(
          { error: 'forbidden', message: 'This needs the editor role.' },
          { status: 403 },
        ),
      ),
    )
    const user = userEvent.setup()
    await renderRoute(builderPath('cta'))

    await user.click(await screen.findByRole('button', { name: 'Publish' }))
    const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
    const confirm = within(dialog).getByRole('button', { name: 'Publish' })
    await waitFor(() => expect(confirm).toBeEnabled())
    await user.click(confirm)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    // Still open, and still answerable: try again, or walk away knowing why.
    expect(dialog).toBeInTheDocument()
    expect(confirm).toBeEnabled()
    // Answered once. `hidden: true`, because the modal marks the page behind it
    // aria-hidden and a default query would not count a banner there.
    expect(screen.queryByText('Could not change what is published')).toBeNull()
    expect(screen.queryAllByRole('alert', { hidden: true })).toHaveLength(1)
    // And nothing went live: the version line says what the API last reported.
    // `hidden: true` again: the bar is behind the modal too.
    const bar = screen.getByRole('navigation', { name: 'Breadcrumb', hidden: true }).parentElement!
    expect(within(bar).getByText(/^(Draft|Published|Changed since published)$/)).toHaveTextContent(
      'Draft',
    )
  })

  it('opens the history from the address the library’s Versions item links to', async () => {
    await renderRoute(`${builderPath('hero')}?versions=true`)

    // Named by the component rather than by the document, and `hero` has no
    // title of its own here — so the sheet says what the library says (§8.3).
    const sheet = await screen.findByRole('dialog', { name: 'Versions of hero' })
    expect(within(sheet).getByText('_schemas/hero (en-US)')).toBeInTheDocument()
  })

  it('opens the history over an unsaved draft without arguing about it', async () => {
    // The sheet is opened by a search parameter (§6.7), so opening it is a
    // navigation — but not one that leaves: nothing is unmounted and nothing
    // is discarded, and the guard is about what leaving would cost.
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await user.type(await screen.findByLabelText('Title'), '!')

    await user.click(screen.getByRole('button', { name: 'Versions' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveValue('Hero!')
  })

  it('still guards the draft on the way to a past version', async () => {
    // `?version=` is the other half of the same address, and it *does* replace
    // the builder — so the guard has everything to say about it.
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))
    await user.type(await screen.findByLabelText('Title'), '!')

    await user.click(screen.getByRole('button', { name: 'Versions' }))
    const sheet = await screen.findByRole('dialog')
    await user.click(within(sheet).getAllByRole('button', { name: 'View' })[0])

    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument()
  })
})
