import { beforeEach, describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { preferJsonView, renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { copy } from '@/lib/copy'
import { readOnlyLabel } from '@/components/editor/content-label'
import { expectBarVersion } from './status-pill'

/** A JSON document at v1 that has never been published. */
const HERO = '/p/acme/content/landing/hero?locale=en-US'

/** A Markdown document at v2 with v1 live: the two-version history. */
const INTRO = '/p/acme/content/docs/intro?locale=en-US'

const WHEN_V1_WENT_LIVE = '2026-09-09T00:00:00.000Z'

/**
 * The bar the breadcrumb and the document's actions share. Found by the
 * breadcrumb it opens with, because the project header above it is now the
 * page's one banner (spec §3.1).
 */
const pageBar = () => screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
const saveButton = () => screen.getByRole('button', { name: 'Save' })

/** As `test/routes/document.test.tsx`: jsdom makes no mutations for CodeMirror. */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

/**
 * Two versions of `docs/intro` that can be told apart — by their content, so a
 * restore can be shown to have used the right one, and by their author, so the
 * two ways a version list names one are both on screen.
 */
function historyOfIntro() {
  state.versions.set(documentId('docs/intro', 'en-US'), [
    fx.versionView({ number: 2, contentHash: 'def', content: '# Intro', message: 'Rewrote it' }),
    fx.versionView({
      number: 1,
      contentHash: 'v1',
      content: '# First words',
      createdBy: 'key:qk_deadbeef',
      publishedAt: WHEN_V1_WENT_LIVE,
    }),
  ])
}

/**
 * Records what the dashboard asked to publish, and lets the real handler answer
 * it: a resolver that returns nothing is not a handler that answered, so msw
 * carries the request on to the next one that matches.
 */
function recordPublish(): { body: unknown } {
  const recorded: { body: unknown } = { body: null }
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/publish', async ({ request }) => {
      recorded.body = await request.clone().json()
    }),
  )
  return recorded
}

/**
 * The same for a write and for an unpublish: what the dashboard sent, with the
 * real handler still answering it.
 */
function recordPut(): { body: unknown } {
  const recorded: { body: unknown } = { body: null }
  server.use(
    http.put('/api/v1/projects/:project/envs/:env/documents/*', async ({ request }) => {
      recorded.body = await request.clone().json()
    }),
  )
  return recorded
}

function recordUnpublish(): { body: unknown } {
  const recorded: { body: unknown } = { body: null }
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/unpublish', async ({ request }) => {
      recorded.body = await request.clone().json()
    }),
  )
  return recorded
}

/**
 * The publish route answering 403, with everything else — `publish-impact`
 * included — left as it is: the person may ask what a publish would change and
 * is refused only when they ask for it.
 */
function refusePublish() {
  server.use(
    http.post('/api/v1/projects/:project/envs/:env/publish', () =>
      HttpResponse.json(
        { error: 'forbidden', message: 'This needs the editor role.' },
        { status: 403 },
      ),
    ),
  )
}

/**
 * The two steps a publish now takes: the page bar asks, and the confirmation is
 * where it is actually agreed to (feature review F1). The button waits for the
 * summary, so the click waits for the button — and the helper waits for the
 * confirmation to *close*, because a modal marks everything behind it
 * `aria-hidden`: `pageBar()` is a plain `getByRole` of the breadcrumb that
 * would not find it while the dialog is up, and would not retry if it did not.
 *
 * `refused` is the one publish that does not close: the API turns it down and
 * the dialog stays to say why. The dialog is handed back either way, so a
 * caller can look inside it.
 */
async function publish({ refused = false }: { refused?: boolean } = {}) {
  await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publish' }))
  const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
  const confirm = within(dialog).getByRole('button', { name: 'Publish' })
  await waitFor(() => expect(confirm).toBeEnabled())
  await userEvent.click(confirm)
  if (!refused) await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  return dialog
}

/**
 * Every test here is about the text, the parse or the draft, and
 * `landing/hero` is bound to a simple schema — so it would open as a form.
 */
beforeEach(() => preferJsonView('landing/hero'))

describe('publishing from the page bar', () => {
  it('publishes the open document alone, and says which version is live', async () => {
    const recorded = recordPublish()
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(within(pageBar()).getByText('Draft')).toBeInTheDocument()

    await publish()

    expect(await within(pageBar()).findByText('Published')).toBeInTheDocument()
    await expectBarVersion('Version 1')
    // The version the summary showed, sent with it: confirming publishes what
    // was reviewed rather than whatever is current when the button is pressed.
    expect(recorded.body).toEqual({
      documents: [{ key: 'landing/hero', locale: 'en-US', version: 1 }],
    })
    // The German document is a different document with its own history, and
    // publishing this one says nothing about it.
    expect(state.documents.get(documentId('landing/hero', 'de-DE'))?.publishedVersion).toBeNull()

    // And the history agrees, which is the other half of what a publish moves.
    // The confirmation is already out of the way — `publish()` waited for it —
    // so the sheet is the only dialog this asks for.
    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(within(sheet).getByRole('listitem')).getByText('Published')).toBeInTheDocument()
  })

  it('asks for a fresh summary when the draft moved on between the summary and the confirm', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publish' }))
    const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
    const confirm = within(dialog).getByRole('button', { name: 'Publish' })
    await waitFor(() => expect(confirm).toBeEnabled())

    // Somebody else saves v2 while the dialog is open.
    const id = documentId('landing/hero', 'en-US')
    const row = state.documents.get(id)!
    state.documents.set(id, { ...row, version: 2, contentHash: 'v2' })

    await userEvent.click(confirm)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'is no longer the current draft',
    )
    expect(confirm).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Refresh summary' }))
    await waitFor(() => expect(dialog).toHaveTextContent('Version 2 goes live'))
    await waitFor(() => expect(confirm).toBeEnabled())

    await userEvent.click(confirm)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.documents.get(id)?.publishedVersion).toBe(2)
  })

  it('flags the draft as ahead of what readers are getting, once it is saved', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    await publish()
    expect(await within(pageBar()).findByText('Published')).toBeInTheDocument()

    retype(container, '{"title": "Newer"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    // v2 is saved, v1 is live: the pill says in words that what is on screen
    // is not what readers get, and its tooltip says which versions.
    expect(await within(pageBar()).findByText('Changed since published')).toBeInTheDocument()
    await expectBarVersion('Version 2 · version 1 is published')
  })

  // The confirmation is opened from a menu item, which is gone by the time it
  // closes; Radix would hand focus back to that and a keyboard user would be
  // dropped at the top of the page.
  it('returns focus to the publishing menu when the confirmation is dismissed', async () => {
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    const actions = within(pageBar()).getByRole('button', { name: 'Publishing actions' })
    await userEvent.click(actions)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(actions).toHaveFocus()
  })

  // Confirming takes the menu away with the thing it was about: nothing is
  // live, so there is no Unpublish, and focus handed to a trigger that is
  // about to unmount falls to `<body>`. Publish is always there.
  it('hands focus to Publish once an unpublish has gone through', async () => {
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))

    expect(await within(pageBar()).findByText('Draft')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.body).not.toHaveFocus()
    expect(within(pageBar()).getByRole('button', { name: 'Publish' })).toHaveFocus()
  })

  // The same, with an edit pending: Publish is refused while the draft is
  // dirty, and a refused button that could not take focus would drop a
  // keyboard user on `<body>` at the very moment the menu goes.
  it('hands focus to Publish after an unpublish even while the draft is dirty', async () => {
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })
    await userEvent.type(screen.getByLabelText('Title'), '!')
    const publish = within(pageBar()).getByRole('button', { name: 'Publish' })
    await waitFor(() => expect(publish).toHaveAccessibleDescription('Save first'))

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))

    expect(await within(pageBar()).findByText('Draft')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.body).not.toHaveFocus()
    expect(publish).toHaveFocus()
    // Still refused: the edit is still unsaved.
    expect(publish).toHaveAttribute('aria-disabled', 'true')
  })

  it('sends the document and locale in the unpublish body', async () => {
    const recorded = recordUnpublish()
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))

    await waitFor(() =>
      expect(recorded.body).toEqual({ documents: [{ key: 'docs/intro', locale: 'en-US' }] }),
    )
  })

  it('asks before taking a document out of delivery, and names it', async () => {
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('docs/intro')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))

    expect(await within(pageBar()).findByText('Draft')).toBeInTheDocument()
    expect(state.documents.get(documentId('docs/intro', 'en-US'))?.publishedVersion).toBeNull()

    // Nothing is live any more, so nothing in the history claims to be — the
    // version keeps its `publishedAt` and gains an `unpublishedAt`, which is
    // the pair the badge reads.
    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).queryByText('Published')).toBeNull()
  })

  it('keeps a refused unpublish in front of the person who asked for it', async () => {
    state.role = 'viewer'
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Unpublish' })
    await userEvent.click(confirm)

    // In the dialog, not behind it: a modal hides the page from sight and from
    // assistive technology, so a banner back there would be no answer at all.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    expect(dialog).toBeInTheDocument()
    // And still answerable: try again, or walk away knowing why.
    expect(confirm).toBeEnabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Still live, and still behind the draft: nothing was taken down.
    expect(within(pageBar()).getByText('Changed since published')).toBeInTheDocument()
  })

  it('keeps a refused unpublish out of the page banner while its dialog is open', async () => {
    state.role = 'viewer'
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )

    // Answered once, in the dialog. A second copy behind the modal is a
    // message nobody can read, and one that would outlive the dialog.
    expect(screen.queryByText('Could not change what is published')).toBeNull()
    // `hidden: true`, because the modal marks the page behind it aria-hidden
    // and a default query would not count a banner there.
    expect(screen.queryAllByRole('alert', { hidden: true })).toHaveLength(1)
  })

  it('keeps a refused publish in front of the person who asked for it', async () => {
    // Not by taking the role away: `publish-impact` needs `content:publish`
    // too, so a viewer never gets as far as the confirm button. The refusal
    // belongs to the publish alone, which is the only thing this is about.
    refusePublish()
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    const dialog = await publish({ refused: true })

    // In the dialog, not behind it: the modal hides the page from sight and
    // from assistive technology alike, so a banner back there would be no
    // answer at all — the same rule the unpublish refusal follows.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This needs the editor role.',
    )
    expect(dialog).toBeInTheDocument()
    // And the pill is untouched by it: it says what the API last reported,
    // which after a failed publish is still the truth. `hidden: true` on both
    // of these, because the modal marks the whole page behind it aria-hidden
    // and a default query would find neither the page bar nor an alert there.
    const hiddenPageBar = screen.getByRole('navigation', { name: 'Breadcrumb', hidden: true })
    expect(within(hiddenPageBar.parentElement!).getByText('Draft')).toBeInTheDocument()
    // Answered once: the page-level banner is gone with the reason for it.
    expect(screen.queryByText('Could not change what is published')).toBeNull()
    expect(screen.queryAllByRole('alert', { hidden: true })).toHaveLength(1)
  })
})

describe('the history sheet', () => {
  it('lists every version newest first, marking the one that is live', async () => {
    historyOfIntro()
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))

    const sheet = await screen.findByRole('dialog')
    const rows = within(sheet).getAllByRole('listitem')
    expect(rows).toHaveLength(2)

    expect(rows[0]).toHaveTextContent('v2')
    expect(within(rows[0]).queryByText('Published')).toBeNull()
    // Whoever wrote it, in terms the reader has rather than an opaque ref.
    expect(within(rows[0]).getByText('you')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Rewrote it')).toBeInTheDocument()

    expect(rows[1]).toHaveTextContent('v1')
    expect(within(rows[1]).getByText('Published')).toBeInTheDocument()
    expect(within(rows[1]).getByText('key qk_deadbeef')).toBeInTheDocument()
  })

  it('lists a history longer than one page, in full', async () => {
    // Sixty: past the fifty the API pages at, so the second page is real.
    state.versions.set(
      documentId('docs/intro', 'en-US'),
      Array.from({ length: 60 }, (_, i) =>
        fx.versionView({ number: 60 - i, contentHash: `v${60 - i}`, content: '# Intro' }),
      ),
    )
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))

    const sheet = await screen.findByRole('dialog')
    await waitFor(() => expect(within(sheet).getAllByRole('listitem')).toHaveLength(60))
    const rows = within(sheet).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('v60')
    expect(rows[59]).toHaveTextContent('v1')
  })

  // A version an environment promotion wrote is the one version in a history
  // whose author is not the whole story: "you" is true and says nothing about
  // where the bytes came from (§9.9).
  it('says which environment and version a promoted or cloned version came from', async () => {
    state.versions.set(documentId('docs/intro', 'en-US'), [
      fx.versionView({
        number: 2,
        contentHash: 'def',
        content: '# Intro',
        promotedFrom: { env: 'staging', version: 4, kind: 'promote' },
      }),
      fx.versionView({
        number: 1,
        contentHash: 'v1',
        content: '# First words',
        promotedFrom: { env: 'main', version: 9, kind: 'clone' },
      }),
    ])
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))

    const sheet = await screen.findByRole('dialog')
    const rows = within(sheet).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Promoted from staging (v4)')).toBeInTheDocument()
    // The other word for the other kind: a clone is not a promotion, and a
    // history that called it one would be the only record saying otherwise.
    expect(within(rows[1]).getByText('Cloned from main (v9)')).toBeInTheDocument()
  })

  it('says nothing about a promotion for a version nobody promoted', async () => {
    historyOfIntro()
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).queryByText(/Promoted from|Cloned from/)).toBeNull()
  })

  it('says so rather than showing a blank panel when there is no history', async () => {
    state.versions.set(documentId('docs/intro', 'en-US'), [])
    await renderRoute(INTRO)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(pageBar()).getByRole('button', { name: 'History' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('No versions yet')).toBeInTheDocument()
    expect(within(sheet).getByText('This document has not been saved yet.')).toBeInTheDocument()
  })
})

describe('viewing a past version', () => {
  it('leaves the body it may have to scroll reachable from the keyboard', async () => {
    historyOfIntro()
    await renderRoute(`${INTRO}&version=1`)

    const body = await screen.findByRole('textbox', { name: readOnlyLabel('v1') })
    // Read-only takes the `contenteditable` away, and with it the only tab
    // stop in the pane — so a version longer than its box would be a region
    // somebody can scroll with a mouse and cannot reach at all otherwise
    // (axe `scrollable-region-focusable`, WCAG 2.1.1).
    expect(body.closest('.cm-editor')?.querySelector('.cm-scroller')).toHaveAttribute(
      'tabindex',
      '0',
    )
  })

  it('shows it read-only and restores it as a new version', async () => {
    historyOfIntro()
    const { router } = await renderRoute(`${INTRO}&version=1`)

    expect(await screen.findByText('Viewing v1 — the current draft is v2')).toBeInTheDocument()
    expect(await screen.findByRole('textbox', { name: readOnlyLabel('v1') })).toHaveTextContent(
      '# First words',
    )
    // Nothing that writes to the draft is on offer while looking at the past.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Restore as new draft' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('docs/intro', 'en-US'))).toMatchObject({
        content: '# First words',
        version: 3,
      }),
    )
    // Appended, never rewritten: v1 is still v1.
    const history = state.versions.get(documentId('docs/intro', 'en-US'))
    expect(history?.[0]).toMatchObject({ number: 3, message: 'Restored v1' })
    expect(history?.at(-1)).toMatchObject({ number: 1, content: '# First words' })

    // And back on the draft, which now holds what was restored into it — in
    // the visual editor, where `# First words` is a heading rather than a hash
    // and two words (§3.1).
    const draft = await screen.findByRole('textbox', { name: 'Document content' })
    expect(within(draft).getByRole('heading', { name: 'First words' })).toBeInTheDocument()
    expect(router.state.location.search.version).toBeUndefined()
  })

  it('keeps the title, order and tags when a version is restored', async () => {
    historyOfIntro()
    // Metadata the version does not carry and the document does: a restore
    // that sent only the body would let the API's defaults erase all three.
    const intro = state.documents.get(documentId('docs/intro', 'en-US'))!
    intro.title = 'Introduction, retitled'
    intro.order = 7
    intro.tags = ['guide', 'start-here']
    const recorded = recordPut()
    await renderRoute(`${INTRO}&version=1`)
    await screen.findByRole('textbox', { name: readOnlyLabel('v1') })

    await userEvent.click(screen.getByRole('button', { name: 'Restore as new draft' }))

    await waitFor(() =>
      expect(recorded.body).toMatchObject({
        content: '# First words',
        title: 'Introduction, retitled',
        order: 7,
        tags: ['guide', 'start-here'],
        message: 'Restored v1',
      }),
    )
  })

  // The API's refusal names the field, and the envelope's own sentence is the
  // generic one; the banner has to say the specific thing. And it is about
  // *this* version: looking at another one is walking away from it.
  it('says why a restore was refused, for that version only', async () => {
    historyOfIntro()
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.title': 'Missing `title`.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { router } = await renderRoute(`${INTRO}&version=1`)
    await screen.findByRole('textbox', { name: readOnlyLabel('v1') })

    await userEvent.click(screen.getByRole('button', { name: 'Restore as new draft' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Could not restore this version')
    expect(banner).toHaveTextContent('title: Missing `title`.')
    expect(banner).not.toHaveTextContent('Could not save the document.')
    // Still on the version, with the offer still open.
    expect(screen.getByRole('button', { name: 'Restore as new draft' })).toBeEnabled()

    await act(() => router.navigate({ href: `${INTRO}&version=2` }))
    expect(await screen.findByText('Viewing v2 — the current draft is v2')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // The second of the two places that show two bodies of one key, and it shows
  // them the same way the Promote screen does (§9.4, §9.9).
  it('compares the version being read with the draft, on the same screen', async () => {
    historyOfIntro()
    await renderRoute(`${INTRO}&version=1`)
    await screen.findByRole('textbox', { name: readOnlyLabel('v1') })

    const toggle = screen.getByRole('button', { name: copy.promote.compareWithDraft })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)

    // Both bodies at once, named for what each of them is — and the version's
    // own single pane gone, because the diff is the same thing said better.
    const diff = await screen.findByRole('group', { name: 'v1 compared with Draft' })
    expect(within(diff).getByText('v1')).toBeInTheDocument()
    expect(within(diff).getByText('Draft')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: readOnlyLabel('v1') })).toBeNull()
    // Read-only on both sides: a version is immutable and the draft is not
    // edited from here.
    for (const pane of within(diff).getAllByRole('textbox')) {
      expect(pane).toHaveAttribute('aria-readonly', 'true')
    }

    // And back: it is a toggle, not a door.
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(await screen.findByRole('textbox', { name: readOnlyLabel('v1') })).toBeInTheDocument()
  })

  it('says so when the address names a version that is not there', async () => {
    historyOfIntro()
    await renderRoute(`${INTRO}&version=9`)

    expect(await screen.findByText('There is no version 9 of this document.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Back to draft' }))
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
  })
})
