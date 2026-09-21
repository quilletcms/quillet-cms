import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/**
 * ProseMirror turns a click or a keystroke into a position in the text by
 * *measuring* what it drew, and jsdom draws nothing — so this file only runs at
 * all because `test/setup.ts` answers the two measurements it makes: what is
 * under a point (nothing) and where a range is (a zero rectangle). Without
 * either, a keystroke reaches the editor and lands nowhere, and the failure is
 * an uncaught `TypeError` rather than a red test.
 */
const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

/** A `page` holding one rich text field beside its title. */
function pageHasBody() {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: {
        title: { type: 'string' },
        body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
      },
      additionalProperties: false,
      'x-quillet': { order: ['title', 'body'] },
    },
  })
}

function documentHolds(content: unknown) {
  const id = documentId('landing/spring', 'en-US')
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

function stored(): Record<string, unknown> {
  return state.documents.get(documentId('landing/spring', 'en-US'))!.content as Record<
    string,
    unknown
  >
}

async function save(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
}

/** The page, open on a body of `<p>Hello</p>`. */
async function openWithHello() {
  pageHasBody()
  documentHolds({ title: 'Spring sale', body: '<p>Hello</p>' })
  await renderRoute(SPRING)
  return screen.findByRole('textbox', { name: 'body' })
}

describe('a rich text field', () => {
  it('shows the HTML the document holds, as rich text rather than as markup', async () => {
    const editor = await openWithHello()

    expect(editor).toHaveTextContent('Hello')
    // Parsed, not escaped: the paragraph is an element, not four characters.
    expect(editor.querySelector('p')).not.toBeNull()
    expect(editor).toHaveAttribute('aria-multiline', 'true')
  })

  it('offers exactly the marks the API keeps', async () => {
    await openWithHello()

    const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' })
    for (const name of [
      'Bold',
      'Italic',
      'Underline',
      'Strikethrough',
      'Heading 1',
      'Heading 2',
      'Heading 3',
      'Bulleted list',
      'Numbered list',
      'Quote',
      'Code block',
      'Divider',
      'Link',
    ]) {
      expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument()
    }
    // Nothing outside the allow-list: the API sanitises an `img` away, so a
    // button that inserted one would be a button whose work the save undoes.
    expect(within(toolbar).queryByRole('button', { name: 'Image' })).toBeNull()
    expect(within(toolbar).getAllByRole('button')).toHaveLength(13)
  })

  it('is one tab stop, with arrow keys between the buttons', async () => {
    const user = userEvent.setup()
    await openWithHello()

    const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' })
    const bold = within(toolbar).getByRole('button', { name: 'Bold' })
    expect(bold).toHaveAttribute('tabindex', '0')
    expect(within(toolbar).getByRole('button', { name: 'Italic' })).toHaveAttribute(
      'tabindex',
      '-1',
    )

    bold.focus()
    await user.keyboard('{ArrowRight}')
    expect(within(toolbar).getByRole('button', { name: 'Italic' })).toHaveFocus()
  })

  it('says which marks the text under the cursor already has', async () => {
    const user = userEvent.setup()
    await openWithHello()

    const heading = screen.getByRole('button', { name: 'Heading 1' })
    expect(heading).toHaveAttribute('aria-pressed', 'false')
    await user.click(heading)
    await waitFor(() => expect(heading).toHaveAttribute('aria-pressed', 'true'))
  })

  it('writes what the editor holds into the body, as HTML', async () => {
    const user = userEvent.setup()
    await openWithHello()

    await user.click(screen.getByRole('button', { name: 'Heading 1' }))
    await save(user)

    await waitFor(() => expect(stored()).toMatchObject({ body: '<h1>Hello</h1>' }))
  })

  it('writes what somebody puts into the editor into the body, as HTML', async () => {
    const user = userEvent.setup()
    const editor = await openWithHello()

    await user.click(editor)
    // Pasted rather than typed, and only here: six keystrokes through
    // ProseMirror in jsdom are six races between its DOM observer and a render,
    // and under a loaded test run one of them is occasionally lost — which
    // would make this test flaky about the environment rather than honest
    // about the editor. A paste is one event and the same path into the
    // document. Typing is verified in a real browser.
    await user.paste('there')
    await waitFor(() => expect(editor).toHaveTextContent(/there/))
    await save(user)

    // *Where* it lands is not asserted: with no layout there is no click
    // position, so jsdom's caret is wherever the DOM selection happened to be.
    // What is asserted is the contract — every letter of what was put in
    // reaches the body, the words already there survive, and the result is
    // still the one paragraph as HTML. An editor that pushed a stale value
    // back in would fail the first of those.
    await waitFor(() => {
      const body = String(stored().body)
      expect(body).toContain('there')
      expect(body).toContain('Hello')
      expect(body).toMatch(/^<p>[^<]*<\/p>$/)
    })
  })

  it('takes the property off the body when the editor is emptied', async () => {
    const user = userEvent.setup()
    const editor = await openWithHello()

    // Everything, then nothing: TipTap's empty document is `<p></p>`, which
    // would be a field somebody filled in with nothing.
    await user.tripleClick(editor)
    await user.keyboard('{Backspace}')
    await waitFor(() => expect(editor).toHaveTextContent(''))
    await save(user)

    await waitFor(() => expect(stored()).not.toHaveProperty('body'))
  })

  it('shows what the server stored after a save, not what was sent', async () => {
    const user = userEvent.setup()
    await openWithHello()
    // The API sanitises before it stores and answers with what it stored
    // (§8.2), so the editor's draft is replaced by the answer as after any
    // save. Stood in for here by a server that cleans something the editor
    // itself would have kept; the double's own sanitiser is asserted in
    // `test/api/handlers.test.ts`.
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', async ({ request }) => {
        const sent = (await request.json()) as { content: Record<string, unknown> }
        const id = documentId('landing/spring', 'en-US')
        const cleaned = { ...sent.content, body: '<p>Cleaned by the server.</p>' }
        const saved = fx.documentView({
          ...state.documents.get(id)!,
          content: cleaned,
          contentHash: hash(cleaned),
          version: 2,
        })
        state.documents.set(id, saved)
        return HttpResponse.json(saved)
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Heading 1' }))
    await save(user)

    expect(await screen.findByRole('textbox', { name: 'body' })).toHaveTextContent(
      'Cleaned by the server.',
    )
  })

  it('puts a 422 about the field under it', async () => {
    const user = userEvent.setup()
    const editor = await openWithHello()
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: { 'content.body': 'This is longer than 10 characters.' },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )

    await user.click(screen.getByRole('button', { name: 'Heading 1' }))
    await save(user)

    await waitFor(() => expect(editor).toHaveAttribute('aria-invalid', 'true'))
    expect(document.getElementById(editor.getAttribute('aria-describedby')!)).toHaveTextContent(
      'This is longer than 10 characters.',
    )
  })

  it('offers only the schemes the API accepts, and says so before the save does', async () => {
    const user = userEvent.setup()
    await openWithHello()

    await user.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Link' })
    const address = within(dialog).getByLabelText('Address')
    await user.type(address, 'javascript:alert(1)')

    expect(
      within(dialog).getByText('Use an http, https, mailto or tel address.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled()
  })

  it('gives the keyboard back to the Link button when the dialog is dismissed', async () => {
    // The dialog is unmounted by its own closing, so Radix's focus scope never
    // restores and the keyboard would land on `<body>` — nowhere at all for
    // anybody working without a pointer, and no way back into the strip.
    const user = userEvent.setup()
    await openWithHello()

    await user.click(screen.getByRole('button', { name: 'Link' }))
    expect(await screen.findByRole('dialog', { name: 'Link' })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Link' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Link' })).toHaveFocus()
  })

  it('links the selected words to an address the API will keep', async () => {
    const user = userEvent.setup()
    const editor = await openWithHello()

    await user.tripleClick(editor)
    await user.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Link' })
    await user.type(within(dialog).getByLabelText('Address'), 'https://shop.example/sale')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await save(user)

    await waitFor(() => expect(String(stored().body)).toContain('href="https://shop.example/sale"'))
  })
})
