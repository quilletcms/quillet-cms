import { describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { copy } from '@/lib/copy'

const HERO = '/p/acme/docs/landing/hero?locale=en'

const CONFLICT =
  'Someone else saved this document — reload to see their version, then reapply your change.'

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
const topBar = () => screen.getByRole('banner')

describe('the document editor', () => {
  it('opens the document in the editor for its type, with nothing to save yet', async () => {
    await renderRoute(HERO)

    const editor = await screen.findByRole('textbox', { name: 'Document content' })
    expect(editor).toHaveTextContent(/"title": "Hello"/)
    // The version is in the top bar, next to what you can do about it.
    expect(within(topBar()).getByText('v1')).toBeInTheDocument()
    // Nothing has changed yet, so there is nothing to save.
    expect(saveButton()).toBeDisabled()
  })

  it('refuses to save text that is not JSON, and says where it stopped being JSON', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hello",')

    expect(await screen.findByText(/Unexpected end|Expected/)).toBeInTheDocument()
    // Changed *and* broken: dirty is not enough to save.
    expect(saveButton()).toBeDisabled()
  })

  it('saves the parsed content and shows the version it became', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hi"}')
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await userEvent.click(saveButton())

    await waitFor(() => {
      const saved = state.documents.get(documentId('landing/hero', 'en'))
      // Parsed, not the text: the API stores JSON, not a string of it.
      expect(saved).toMatchObject({ content: { title: 'Hi' }, version: 2 })
    })
    expect(await within(topBar()).findByText('v2')).toBeInTheDocument()
    expect(screen.getByText('Saved.')).toBeInTheDocument()
    await waitFor(() => expect(saveButton()).toBeDisabled())
  })

  it('saves on Ctrl+S without letting the browser take the keystroke', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Keyboard"}')
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await userEvent.keyboard('{Control>}s{/Control}')

    await waitFor(() =>
      expect(state.documents.get(documentId('landing/hero', 'en'))).toMatchObject({
        content: { title: 'Keyboard' },
      }),
    )
  })

  it('offers a reload when somebody else saved first', async () => {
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
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Mine"}')
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await userEvent.click(saveButton())

    expect(await screen.findByText(CONFLICT)).toBeInTheDocument()

    // Reloading is the way out: their version replaces the draft, and the
    // banner goes with it.
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Document content' })).toHaveTextContent(
        /"title": "Hello"/,
      ),
    )
    expect(screen.queryByText(CONFLICT)).toBeNull()
  })

  it('opens a Markdown document in the Markdown editor, preview and all', async () => {
    await renderRoute('/p/acme/docs/docs/intro?locale=en')

    expect(await screen.findByRole('textbox', { name: 'Document content' })).toHaveTextContent(
      '# Intro',
    )
    // The preview beside it, rendered rather than escaped.
    expect(screen.getByRole('heading', { name: 'Intro' })).toBeInTheDocument()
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

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/p/acme/docs/landing/hero')

    await userEvent.click(leaveFolder())
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/docs'))
  })
})

describe('a document that is not there', () => {
  it('says so plainly in the project’s default locale', async () => {
    await renderRoute('/p/acme/docs/landing/nothing')
    expect(await screen.findByText('No such document.')).toBeInTheDocument()
  })

  // The same 404 in another locale is a different fact: the document exists,
  // nobody has translated it. Task 8 turns this into the full screen — the
  // fallback and the offer to start from it — and this is the sentence it
  // grows out of.
  it('says a translation is missing when the locale is not the default', async () => {
    await renderRoute('/p/acme/docs/docs/intro?locale=de')
    expect(await screen.findByText(copy.noTranslationYet('de'))).toBeInTheDocument()
  })
})
