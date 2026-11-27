import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { preferJsonView, renderRoute } from '../render'
import { server } from '../msw/server'
import { fx, hash } from '../msw/fixtures'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { copy } from '@/lib/copy'
import { rememberIndexAddress } from '@/lib/index-address'
import { expectBarVersion } from './status-pill'

const HERO = '/p/acme/content/landing/hero?locale=en-US'

const CONFLICT =
  'Someone else saved this document — reload to see their version, then reapply your change.'

/** The text `landing/hero` starts with, as the editor prints it. */
const THEIRS = '{\n  "title": "Hello"\n}'

/** Answers the next save with a 409, as a second person's write would. */
function somebodyElseSavesFirst() {
  server.use(
    http.put(
      '/api/v1/projects/:project/envs/:env/documents/*',
      () =>
        HttpResponse.json(
          { error: 'conflict', message: 'This document changed while you were editing it.' },
          { status: 409 },
        ),
      { once: true },
    ),
  )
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

/**
 * Replaces the editor's text the way a person would, at the level jsdom can
 * reach: CodeMirror listens for DOM mutations a real browser makes and jsdom
 * makes none, so the change goes in through the view it would have produced.
 * Everything downstream — `onChange`, the draft, the parse, Save — is the same
 * code path a keystroke takes.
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
 * Every test here is about the text, the parse or the draft, and
 * `landing/hero` is bound to a simple schema — so it would open as a form.
 */
beforeEach(() => preferJsonView('landing/hero'))

describe('the document editor', () => {
  it('opens the document in the editor for its type, with nothing to save yet', async () => {
    await renderRoute(HERO)

    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    expect(editor).toHaveTextContent(/"title": "Hello"/)
    // The version is on the page bar, in the status pill's tooltip.
    await expectBarVersion('Version 1')
    // Nothing has changed yet, so there is nothing to save.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('opens a lake key on its own page rather than in the editor', async () => {
    seedLakeWorld()
    const { router } = await renderRoute('/p/acme/content/_lakes/checkout-errors?env=staging')

    // Before anything is drawn: `renderRoute` settles the redirect first, so
    // the editor never mounts on a body that is a lake's structure.
    expect(router.state.location.pathname).toBe('/p/acme/lakes/checkout-errors')
    expect(router.state.location.search).toEqual({ env: 'staging' })
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
  })

  it('opens the lakes folder’s _index in the editor, as the settings it is', async () => {
    seedLakeWorld()
    state.documents.set(
      documentId('_lakes/_index', 'en-US'),
      fx.documentView({ key: '_lakes/_index', title: 'Lakes', content: { title: 'Lakes' } }),
    )
    const { router } = await renderRoute('/p/acme/content/_lakes/_index?env=staging')

    expect(router.state.location.pathname).toBe('/p/acme/content/_lakes/_index')
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
  })

  it('refuses to save text that is not JSON, and says where it stopped being JSON', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hello",')

    expect(
      await screen.findByText(
        'The document ends before it is finished — a bracket or brace is still open.',
      ),
    ).toBeInTheDocument()
    // Changed *and* broken: dirty is not enough to save.
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('saves the parsed content and shows the version it became', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hi"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    await waitFor(() => {
      const saved = state.documents.get(documentId('landing/hero', 'en-US'))
      // Parsed, not the text: the API stores JSON, not a string of it.
      expect(saved).toMatchObject({ content: { title: 'Hi' }, version: 2 })
    })
    await expectBarVersion('Version 2')
    expect(screen.getByText('Saved.')).toBeInTheDocument()
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))
  })

  /**
   * The banner's stay, jumped past on a fake clock. Real time still passes,
   * so the router, msw and the editor run as they do; the clock is only there
   * so the test does not wait three seconds for the banner to go.
   */
  function fakeClock() {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    return userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  }

  /**
   * The one thing a save must not do is move the person: "Saved." is news, and
   * news is announced by the live region, not by taking focus. Asserted at the
   * two moments a focus move could happen — when the banner arrives, and when
   * it leaves and a removed element's focus would fall to `<body>`.
   */
  async function expectFocusToStayOn(element: HTMLElement) {
    const saved = await screen.findByText('Saved.')
    expect(element).toHaveFocus()
    // Announced once: one live region, and the sentence in it and nowhere else.
    expect(saved.closest('[role="status"]')).not.toBeNull()
    expect(screen.getAllByText('Saved.')).toHaveLength(1)

    await act(async () => {
      vi.advanceTimersByTime(3000)
    })

    expect(screen.queryByText('Saved.')).toBeNull()
    expect(element).toHaveFocus()
  }

  it('leaves focus on Save when a click saved, while the banner is up and after it goes', async () => {
    const user = fakeClock()
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    await user.type(screen.getByLabelText('Title'), '!')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))

    await user.click(saveButton())

    // Save can keep focus with nothing left to save because it is
    // `aria-disabled` rather than `disabled`.
    await expectFocusToStayOn(saveButton())
  })

  it('leaves focus in the editor when Ctrl+S saved from it', async () => {
    const user = fakeClock()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    retype(container, '{"title": "Keyboard"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    editor().focus()
    expect(editor()).toHaveFocus()

    await user.keyboard('{Control>}s{/Control}')

    await expectFocusToStayOn(editor())
  })

  it('leaves focus in the Title field when Ctrl+S saved from it', async () => {
    const user = fakeClock()
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    const title = screen.getByLabelText('Title')
    await user.type(title, '!')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    expect(title).toHaveFocus()

    await user.keyboard('{Control>}s{/Control}')

    await expectFocusToStayOn(title)
  })

  it('keeps Save reachable with nothing to save, and saves nothing when pressed', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    const puts: string[] = []
    const record = ({ request }: { request: Request }) => {
      if (request.method === 'PUT') puts.push(request.url)
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))

    // `aria-disabled` rather than `disabled`: a keyboard user can still land
    // on Save and hear that there is nothing to save, and focus has somewhere
    // to return to after a save — a `disabled` button is not in the tab
    // order and cannot take focus at all.
    const save = saveButton()
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).not.toHaveAttribute('disabled')
    save.focus()
    expect(save).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(save)
    await userEvent.type(screen.getByLabelText('Title'), '{Enter}')
    expect(puts).toEqual([])
  })

  it('saves a title on its own, without inventing a version of the text', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    const before = state.versions.get(documentId('landing/hero', 'en-US'))?.length

    // Only the metadata changes: the content goes up with it, byte for byte.
    await userEvent.type(screen.getByLabelText('Title'), ' v2')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    await waitFor(() => {
      const saved = state.documents.get(documentId('landing/hero', 'en-US'))
      expect(saved).toMatchObject({ title: 'Hero v2', content: { title: 'Hello' }, version: 1 })
    })
    // Still v1, and still one version: the API appends nothing when the bytes
    // are unchanged, and this is the flow that relies on it.
    expect(state.versions.get(documentId('landing/hero', 'en-US'))).toHaveLength(before!)
    await expectBarVersion('Version 1')
    expect(screen.getByText('Saved.')).toBeInTheDocument()
  })

  // The binding goes up in the same `PUT` as everything else: metadata and
  // content are one document and one write (spec §9.2).
  it('binds the document to a schema and sends it with the save', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    // A body the new schema accepts, because the binding is measured on the
    // same write: `cta` wants `label` and knows nothing of `title`.
    retype(container, '{"label": "Go"}')
    await userEvent.click(screen.getByRole('combobox', { name: 'Schema' }))
    await userEvent.click(await screen.findByRole('option', { name: 'cta' }))
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    await waitFor(() => {
      const saved = state.documents.get(documentId('landing/hero', 'en-US'))
      // Stored as the document's own, so it now wins over the folder's default.
      expect(saved).toMatchObject({ schema: 'cta', content: { label: 'Go' } })
    })
  })

  // `landing/_index` is not a document a schema describes — it is where the
  // folder says which schema describes its neighbours.
  it('says what a folder’s settings are for, and offers them no schema', async () => {
    await renderRoute('/p/acme/content/landing/_index?locale=en-US')
    await screen.findByRole('textbox', { name: 'Document content' })

    expect(screen.getByText(/^Folder settings\./, { selector: 'p' })).toHaveTextContent(
      'Set defaultSchema to a schema name to validate every JSON document in this folder.',
    )
    expect(screen.queryByRole('combobox', { name: 'Schema' })).not.toBeInTheDocument()
  })

  // The tree reads `landing/_index` as the folder's settings, the editor reads
  // it as a document, and the two used to share one cache entry: whichever
  // asked first answered the other, and the editor crashed on a `FolderMeta`
  // with no `key`. So the tree goes first here, and the editor must still open.
  it('opens a folder’s settings after the tree has already read them', async () => {
    const { router, queryClient } = await renderRoute('/p/acme/content?prefix=landing/')
    await screen.findByRole('tree', { name: 'Documents' })
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))

    await act(() => router.navigate({ href: '/p/acme/content/landing/_index?locale=en-US' }))
    await screen.findByRole('textbox', { name: 'Document content' })

    expect(screen.getByText(/^Folder settings\./, { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByText(copy.somethingWentWrong)).not.toBeInTheDocument()
  })

  it('takes Ctrl+S away from the browser even with nothing to save', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')

    // "Save page as…" is never what somebody in an editor meant, dirty or not.
    const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    // And nothing was written: there was nothing to write.
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.version).toBe(1)
  })

  it('saves on Ctrl+S without letting the browser take the keystroke', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Keyboard"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.keyboard('{Control>}s{/Control}')

    await waitFor(() =>
      expect(state.documents.get(documentId('landing/hero', 'en-US'))).toMatchObject({
        content: { title: 'Keyboard' },
      }),
    )
  })

  it('offers a reload when somebody else saved first, and asks before it costs anything', async () => {
    somebodyElseSavesFirst()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Mine"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    expect(await screen.findByText(CONFLICT)).toBeInTheDocument()
    // The live region is the sentence; Reload sits beside it, so the alert
    // announces what happened and not a button.
    const conflict = screen.getByText(CONFLICT).closest('[role="alert"]')
    expect(conflict).not.toBeNull()
    expect(within(conflict as HTMLElement).queryByRole('button')).toBeNull()

    // Reloading throws the unsaved edit away, so it is a decision, and the
    // decision names the document it is about.
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Discard your changes?')
    expect(dialog).toHaveTextContent('landing/hero')

    // Cancelling costs nothing: the edit and the reason to reload both stay.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(editor()).toHaveTextContent(/"title": "Mine"/)
    expect(screen.getByText(CONFLICT)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Discard and reload',
      }),
    )

    // Their version, and the conflict resolved…
    await waitFor(() => expect(editor()).toHaveTextContent(/"title": "Hello"/))
    expect(screen.queryByText(CONFLICT)).toBeNull()

    // …and the discarded edit still within reach, which is the half of
    // "reapply your change" a button has to provide.
    await userEvent.click(await screen.findByRole('button', { name: 'Restore them' }))
    await waitFor(() => expect(editor()).toHaveTextContent(/"title": "Mine"/))
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByRole('button', { name: 'Restore them' })).toBeNull()
  })

  it('sends the loaded content hash so a moved-on document is refused', async () => {
    const sent = recordIfMatch()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    const loaded = state.documents.get(documentId('landing/hero', 'en-US'))!.contentHash

    // Somebody else saves in between: the head moves, and the editor is still
    // holding the hash it loaded.
    state.documents.get(documentId('landing/hero', 'en-US'))!.contentHash = 'moved-on'
    retype(container, '{"title": "Mine"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    // The real double's 409, not a staged one: the header is what earned it.
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(sent.headers).toEqual([`W/"${loaded}"`])
    // And nothing was written over their version.
    expect(state.documents.get(documentId('landing/hero', 'en-US'))?.content).toEqual({
      title: 'Hello',
    })
  })

  it('carries the hash of what it just saved into the next save', async () => {
    const sent = recordIfMatch()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hi"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await expectBarVersion('Version 2')

    // A second edit, saved before anything else could happen: the condition is
    // the head this editor made a moment ago, not the one it opened with.
    retype(container, '{"title": "Hi again"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await expectBarVersion('Version 3')

    expect(sent.headers).toEqual([
      `W/"${hash({ title: 'Hello' })}"`,
      `W/"${hash({ title: 'Hi' })}"`,
    ])
    expect(screen.queryByText(CONFLICT)).toBeNull()
  })

  it('puts a refusal of the body as a whole in the editor banner', async () => {
    const REFUSED = 'Send If-Match as W/"<contentHash>", quoting a contentHash this API gave you.'
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: { _form: REFUSED },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Mine"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    // Not about any path in the body, so not under the editor; not about any
    // input, so not under a field. The page banner is the one place left —
    // above the grid, not in the aside — and the envelope's own summary is not
    // repeated over it.
    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent(REFUSED)
    expect(banner).toHaveTextContent('Could not save this document')
    expect(banner).not.toHaveTextContent('Could not save the document.')
    expect(banner.closest('aside')).toBeNull()
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(screen.queryByText(CONFLICT)).toBeNull()
  })

  it('reloads without asking when there is nothing to lose', async () => {
    somebodyElseSavesFirst()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Mine"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument()

    // Typed back to exactly what was there: the conflict still stands, but the
    // reload has nothing of theirs to throw away.
    retype(container, THEIRS)
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(screen.queryByText(CONFLICT)).toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Restore them' })).toBeNull()
  })

  it('opens a Markdown document in the visual editor, its source one tab away', async () => {
    await renderRoute('/p/acme/content/docs/intro?locale=en-US')

    // Structure rather than markup (§3.1): the `#` is an `<h1>`, not a
    // character somebody has to read past.
    const visual = await screen.findByRole('textbox', { name: 'Document content' })
    expect(within(visual).getByRole('heading', { name: 'Intro' })).toBeInTheDocument()
    expect(visual.textContent).not.toContain('#')

    await userEvent.click(screen.getByRole('tab', { name: 'Source' }))
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toHaveTextContent(
      '# Intro',
    )
    // The preview beside it, rendered rather than escaped.
    expect(screen.getByRole('heading', { name: 'Intro' })).toBeInTheDocument()
  })

  it('puts a failed metadata save in the editor banner, not in the aside', async () => {
    state.role = 'viewer'
    await renderRoute(HERO)
    await userEvent.type(await screen.findByLabelText('Title'), 'x')
    await userEvent.click(saveButton())

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Could not save this document')
    expect(banner).toHaveTextContent('This needs the editor role.')
    // Page-level, in the banner stack above the grid: a 320px column is not
    // where a person looks for "the save was refused".
    expect(banner.closest('aside')).toBeNull()
    // And still unsaved: nothing about the edit was wrong.
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('will not let unsaved changes be navigated away from by accident', async () => {
    const { container, router } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    retype(container, '{"title": "Unsaved"}')

    const leaveFolder = () => screen.getByRole('link', { name: 'landing' })

    await userEvent.click(leaveFolder())
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Leave without saving?')
    // Named, so nobody discards the wrong document's work.
    expect(dialog).toHaveTextContent('landing/hero')
    // And says what is actually dirty: the text, not the details.
    expect(dialog).toHaveTextContent(
      'This document has unsaved changes to its content. Leaving now discards them.',
    )

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero')

    await userEvent.click(leaveFolder())
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content'))
  })
})

describe('what the leave dialog says is unsaved', () => {
  it('says only the metadata is unsaved when only the metadata changed', async () => {
    await renderRoute(HERO)
    await userEvent.type(await screen.findByLabelText('Title'), '!')
    await userEvent.click(screen.getByRole('link', { name: 'All projects' }))
    expect(
      await screen.findByText(
        'The title, tags and other details of this document have unsaved changes. Leaving now discards them.',
      ),
    ).toBeInTheDocument()
  })

  it('says both when both the content and the metadata changed', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    retype(container, '{"title": "Unsaved"}')
    await userEvent.type(screen.getByLabelText('Title'), '!')
    await userEvent.click(screen.getByRole('link', { name: 'All projects' }))
    expect(
      await screen.findByText(
        'This document has unsaved changes to its content and its details. Leaving now discards them.',
      ),
    ).toBeInTheDocument()
  })
})

describe('a document that is not there', () => {
  it('says so plainly in the project’s default locale', async () => {
    await renderRoute('/p/acme/content/landing/nothing')
    expect(await screen.findByText('No such document.')).toBeInTheDocument()
  })

  // The same 404 in another locale is a different fact: the document exists,
  // nobody has translated it. Task 8 turns this into the full screen — the
  // fallback and the offer to start from it — and this is the sentence it
  // grows out of.
  it('says a translation is missing when the locale is not the default', async () => {
    await renderRoute('/p/acme/content/docs/intro?locale=de-DE')
    expect(await screen.findByText(copy.noTranslationYet('de-DE'))).toBeInTheDocument()
  })
})

describe("the editor's landmarks", () => {
  // The column beside the body is a complementary landmark, and one with no
  // name is "complementary" and nothing more to a screen reader listing them.
  it('names the document aside', async () => {
    await renderRoute(HERO)
    expect(
      await screen.findByRole('complementary', { name: 'About this document' }),
    ).toBeInTheDocument()
  })

  // The outline a heading-navigating reader hears: the document, then the
  // aside, then the aside's panels *under* it — not four level-2 headings of
  // which the first is the parent of the other three. On a translation, so
  // every panel the aside can hold is there — and referenced, because Used by
  // is only a card while something points here (spec §5.3).
  it('nests the aside’s panels under its heading, under the page’s', async () => {
    state.documents.set(
      documentId('pages/home', 'en-US'),
      fx.documentView({ key: 'pages/home', content: { hero: { $ref: 'landing/hero' } } }),
    )
    await renderRoute('/p/acme/content/landing/hero?locale=de-DE')
    await screen.findByRole('complementary', { name: 'About this document' })
    await screen.findByRole('heading', { name: /inherited from en-US/ })
    await screen.findByRole('heading', { name: 'Used by' })

    const outline = screen
      .getAllByRole('heading')
      .map((heading) => [Number(heading.tagName.slice(1)), heading.textContent])
    expect(outline).toEqual([
      [1, 'landing/hero (de-DE)'],
      [2, 'About this document'],
      [3, expect.stringMatching(/inherited from en-US/)],
      [3, 'Translations'],
      [3, 'Used by'],
      // A copy's card has its groups, nested under it.
      [4, 'In data lakes'],
      [4, 'In documents'],
      [3, 'Details'],
      [3, 'Publishing'],
      [3, 'Change note'],
    ])
  })
})

describe('coming back to the list', () => {
  it('offers a way back to the list it came from', async () => {
    rememberIndexAddress('acme', 'main', { view: 'unpublished', sort: 'key', dir: 'asc' })
    await renderRoute(HERO)

    const back = await screen.findByRole('link', { name: 'Back to list' })
    // The view and the ordering, exactly as they were left: a queue is read
    // from the top, and coming back to the plain index loses the place.
    const href = back.getAttribute('href') ?? ''
    expect(href).toContain('/p/acme/content')
    expect(href).toContain('view=unpublished')
    expect(href).toContain('sort=key')
    expect(href).toContain('dir=asc')
  })

  it('offers nothing when there is no list to go back to', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    // A back link to the plain index is what the tree and the breadcrumb
    // already are; one that led nowhere in particular would be furniture.
    expect(screen.queryByRole('link', { name: 'Back to list' })).toBeNull()
  })
})
