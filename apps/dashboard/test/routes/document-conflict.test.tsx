import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { preferJsonView, renderRoute } from '../render'
import { server } from '../msw/server'
import { fx, hash } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

const HERO = '/p/acme/content/landing/hero?locale=en-US'
const INTRO = '/p/acme/content/docs/intro?locale=en-US'

const CONFLICT =
  'Someone else saved this document — reload to see their version, then reapply your change.'

const PANEL = 'Resolve the conflict'

/**
 * Somebody else's save, landed in the double's world before this editor's own.
 *
 * Written into `state.documents` rather than staged as a 409, so the refusal is
 * the real one the `If-Match` header earns — and so the panel's read of "the
 * latest saved version" has an actual newer version to find.
 */
function theirsLanded(content: unknown = { title: 'Theirs' }, extra: Partial<DocumentView> = {}) {
  const id = documentId('landing/hero', 'en-US')
  const row = state.documents.get(id)!
  state.documents.set(id, {
    ...row,
    version: (row.version ?? 1) + 1,
    ...extra,
    content,
    contentHash: hash(content),
  })
}

/**
 * The `If-Match` of every save the screen sends, in order — read off the wire
 * rather than off the hook, because the header is the contract.
 */
function recordIfMatch(): { headers: (string | null)[] } {
  const sent: { headers: (string | null)[] } = { headers: [] }
  const record = ({ request }: { request: Request }) => {
    if (request.method === 'PUT') sent.headers.push(request.headers.get('If-Match'))
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

/** The body of the last save, for the half of it the header does not carry. */
function recordPut(): { body: unknown } {
  const recorded: { body: unknown } = { body: null }
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', async ({ request }) => {
      recorded.body = await request.clone().json()
    }),
  )
  return recorded
}

/**
 * The next read of `landing/hero` refused, as a revoked role would refuse it.
 *
 * Narrowed to the one key and fired once: every schema the editor resolves is a
 * `documents/*` read too, and a blanket handler would be spent on one of those
 * long before the panel asked for anything.
 */
function latestUnreadable() {
  let used = false
  server.use(
    http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
      if (used || !request.url.includes('landing/hero')) return undefined
      used = true
      return HttpResponse.json(
        { error: 'forbidden', message: 'This needs the editor role.' },
        { status: 403 },
      )
    }),
  )
}

/**
 * Replaces an editor's text the way a person would, at the level jsdom can
 * reach: CodeMirror listens for DOM mutations a real browser makes and jsdom
 * makes none, so the change goes in through the view it would have produced.
 */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

const saveButton = () => screen.getByRole('button', { name: 'Save' })
const editor = () => screen.getByRole('textbox', { name: 'Document content' })
/**
 * The bar the breadcrumb and the document's actions share. Found by the
 * breadcrumb it opens with, because the project header above it is now the
 * page's one banner (spec §3.1).
 */
const topBar = () => screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
const panel = () => screen.getByRole('region', { name: PANEL })
const result = () => within(panel()).getByRole('textbox', { name: 'Result' })

/** A refused save, and the recovery panel open over what it refused. */
async function openThePanel(container: HTMLElement, mine = '{\n  "title": "Mine"\n}') {
  retype(container, mine)
  await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
  await userEvent.click(saveButton())
  await screen.findByText(CONFLICT)
  await userEvent.click(screen.getByRole('button', { name: 'Compare and resolve' }))
  await screen.findByRole('region', { name: PANEL })
  await within(panel()).findByRole('textbox', { name: 'Result' })
}

/** Every test here is about the text, and `landing/hero` would open as a form. */
beforeEach(() => preferJsonView('landing/hero'))

describe('resolving a conflicting save', () => {
  it('offers to compare, and shows both sides against the version that was loaded', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)

    const theirs = await within(panel()).findByRole('list', { name: 'Their changes' })
    expect(theirs).toHaveTextContent('Removed: "title": "Hello"')
    expect(theirs).toHaveTextContent('Added: "title": "Theirs"')
    const yours = within(panel()).getByRole('list', { name: 'Your changes' })
    expect(yours).toHaveTextContent('Removed: "title": "Hello"')
    expect(yours).toHaveTextContent('Added: "title": "Mine"')
    // Which version the result will be saved against, said in the panel.
    expect(panel()).toHaveTextContent('Latest saved is v2')
    // The result starts as yours: nothing is thrown away by opening this.
    expect(result()).toHaveTextContent('Mine')
  })

  it('saves the result against the latest version and returns to the editor on it', async () => {
    const sent = recordIfMatch()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    retype(panel(), '{"title": "Both"}')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Save resolved version' }))

    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    // Against *their* version, not the one this editor loaded.
    expect(sent.headers.at(-1)).toBe(`W/"${hash({ title: 'Theirs' })}"`)
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({
      title: 'Both',
    })
    expect(screen.queryByText(CONFLICT)).toBeNull()
    expect(editor()).toHaveTextContent('Both')
    await waitFor(() => expect(within(topBar()).getByText('v3')).toBeInTheDocument())
    // And the next ordinary save is conditioned on what was just written.
    retype(container, '{"title": "After"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await waitFor(() => expect(sent.headers.at(-1)).toBe(`W/"${hash({ title: 'Both' })}"`))
  })

  it('keeps the result and refreshes the comparison when someone saves again', async () => {
    const sent = recordIfMatch()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    retype(panel(), '{"title": "Both"}')

    // A third save lands while the result is being written.
    theirsLanded({ title: 'Again' })
    await userEvent.click(within(panel()).getByRole('button', { name: 'Save resolved version' }))

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('moved on again')
    expect(result()).toHaveTextContent('Both')
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({
      title: 'Again',
    })

    await userEvent.click(within(panel()).getByRole('button', { name: 'Refresh comparison' }))
    await waitFor(() => expect(panel()).toHaveTextContent('Latest saved is v3'))
    expect(result()).toHaveTextContent('Both')

    await userEvent.click(within(panel()).getByRole('button', { name: 'Save resolved version' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    expect(sent.headers.at(-1)).toBe(`W/"${hash({ title: 'Again' })}"`)
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({
      title: 'Both',
    })
  })

  it('resets the result to theirs or to yours, asking first when it was edited', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    retype(panel(), '{"title": "Edited by hand"}')

    // Hand-made reconciliation is not thrown away without a question.
    await userEvent.click(within(panel()).getByRole('button', { name: 'Reset to latest' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Discard your result?')
    expect(dialog).toHaveTextContent('landing/hero')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard and reset' }))
    await waitFor(() => expect(result()).toHaveTextContent('Theirs'))

    // Untouched since that reset, so there is nothing left to discard.
    await userEvent.click(within(panel()).getByRole('button', { name: 'Reset to yours' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(result()).toHaveTextContent('Mine'))
  })

  it('cancels back to the local draft with the conflict still shown', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    retype(panel(), '{"title": "Thrown away"}')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    // The draft, not their version and not the abandoned result.
    expect(editor()).toHaveTextContent('Mine')
    expect(screen.getByText(CONFLICT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Compare and resolve' })).toBeInTheDocument()
  })

  it('shows a refused result beside the result and keeps it editable', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    // A result that is not JSON yet has nothing to send, so there is no save
    // to offer for it.
    retype(panel(), '{"title":')
    const save = within(panel()).getByRole('button', { name: 'Save resolved version' })
    await waitFor(() => expect(save).toBeDisabled())

    // `landing/hero` is bound to a schema whose `title` is a string.
    retype(panel(), '{"title": 5}')
    await waitFor(() => expect(save).not.toBeDisabled())
    await userEvent.click(within(panel()).getByRole('button', { name: 'Save resolved version' }))

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('title')
    expect(screen.getByRole('region', { name: PANEL })).toBeInTheDocument()
    expect(result()).toHaveAttribute('contenteditable', 'true')
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({
      title: 'Theirs',
    })
  })

  it('shows both sides of the metadata and saves the chosen side', async () => {
    const recorded = recordPut()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.clear(screen.getByLabelText('Title'))
    await userEvent.type(screen.getByLabelText('Title'), 'Mine title')
    theirsLanded({ title: 'Theirs' }, { title: 'Their title' })
    await openThePanel(container)

    // The token covers content only, so both titles are shown rather than one
    // of them being claimed as safe.
    const row = within(panel()).getByRole('group', { name: 'Title' })
    expect(row).toHaveTextContent('Mine title')
    expect(row).toHaveTextContent('Their title')
    // Only what actually differs: nobody touched the order or the tags.
    expect(within(panel()).queryByRole('group', { name: 'Order' })).toBeNull()

    await userEvent.click(within(row).getByRole('radio', { name: 'Latest' }))
    await userEvent.click(within(panel()).getByRole('button', { name: 'Save resolved version' }))

    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    expect(recorded.body).toMatchObject({
      content: { title: 'Mine' },
      title: 'Their title',
      message: 'Resolved a conflict with v2',
    })
  })

  it('says so and keeps the result when the latest cannot be read', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    retype(container, '{\n  "title": "Mine"\n}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await screen.findByText(CONFLICT)
    latestUnreadable()
    await userEvent.click(screen.getByRole('button', { name: 'Compare and resolve' }))

    const failed = await within(await screen.findByRole('region', { name: PANEL })).findByRole(
      'alert',
    )
    expect(failed).toHaveTextContent('Could not read the latest saved version.')
    expect(failed).toHaveTextContent('This needs the editor role.')
    // Never replaced by a read that failed.
    expect(result()).toHaveTextContent('Mine')
    // And nothing can be saved against a version nobody could read.
    expect(within(panel()).getByRole('button', { name: 'Save resolved version' })).toBeDisabled()

    await userEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))
    await within(panel()).findByRole('list', { name: 'Their changes' })
    expect(result()).toHaveTextContent('Mine')
    expect(panel()).toHaveTextContent('Latest saved is v2')
    // And saveable again, now that there is a version to save against.
    expect(
      within(panel()).getByRole('button', { name: 'Save resolved version' }),
    ).not.toBeDisabled()
  })

  it('leaves the metadata to the comparison while it is open', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    expect(screen.getByLabelText('Title')).not.toBeDisabled()
    await openThePanel(container)

    // There would be nowhere for a title typed here to go: the resolved save
    // carries the side chosen in the panel, and the read after it puts these
    // fields back to what was saved.
    expect(screen.getByLabelText('Title')).toBeDisabled()
    expect(screen.getByLabelText('Order')).toBeDisabled()
    expect(screen.getByLabelText('Message')).toBeDisabled()
    expect(
      screen.getByText('Metadata is chosen in the comparison while a conflict is open.'),
    ).toBeInTheDocument()

    // And available again the moment the comparison is closed.
    await userEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByLabelText('Title')).not.toBeDisabled())
  })

  it('closes the comparison when the environment changes, and writes nothing there', async () => {
    const sent: string[] = []
    const record = ({ request }: { request: Request }) => {
      if (request.method === 'PUT') sent.push(request.url)
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))
    // The remembered view is per environment, and this test reads the text on
    // both sides of the switch.
    preferJsonView('landing/hero', fx.project.slug, 'staging')

    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    theirsLanded()

    await openThePanel(container)
    retype(panel(), '{"title": "Both"}')

    // The switcher navigates to the same address with another `?env=`, so
    // nothing here is unmounted by the routing itself — the editor's key is.
    await userEvent.click(screen.getByRole('combobox', { name: 'Environment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))

    // The unsaved-changes guard stands in the way first, which is the other
    // half of the protection; this is about what happens once somebody goes
    // through with it anyway.
    const leaving = await screen.findByRole('dialog')
    expect(leaving).toHaveTextContent('Leave without saving?')
    await userEvent.click(within(leaving).getByRole('button', { name: 'Leave' }))

    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    // Not merely hidden: the conflict, the draft and the result are all gone
    // with the editor, and what is on screen is the other environment's
    // document rather than this one's unsaved reconciliation.
    expect(screen.queryByText(CONFLICT)).toBeNull()
    await waitFor(() => expect(editor()).toHaveTextContent('Theirs'))
    expect(editor()).not.toHaveTextContent('Both')
    expect(sent.filter((url) => url.includes('/envs/staging/'))).toEqual([])
  })

  it('compares a Markdown document in its own editor', async () => {
    const { container } = await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })
    // Typed in Source, because `retype` speaks CodeMirror — and because what
    // is being tested is the conflict panel, not which of a Markdown
    // document's two editors the change was made in.
    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    await screen.findByRole('textbox', { name: 'Document content' })

    const id = documentId('docs/intro', 'en-US')
    const row = state.documents.get(id)!
    state.documents.set(id, {
      ...row,
      content: '# Theirs',
      contentHash: hash('# Theirs'),
      version: 3,
    })

    retype(container, '# Mine')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await screen.findByText(CONFLICT)
    await userEvent.click(screen.getByRole('button', { name: 'Compare and resolve' }))

    await screen.findByRole('region', { name: PANEL })
    expect(await within(panel()).findByRole('textbox', { name: 'Result' })).toHaveTextContent(
      '# Mine',
    )
    const theirs = await within(panel()).findByRole('list', { name: 'Their changes' })
    expect(theirs).toHaveTextContent('Added: # Theirs')
  })
})
