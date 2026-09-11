import { describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'

/** `landing/hero`, which the folder binds to the `hero` schema. */
const HERO = '/p/acme/docs/landing/hero?locale=en'

/** A folder's settings: a body with rules in it, which no schema describes. */
const SETTINGS = '/p/acme/docs/landing/_index?locale=en'

/**
 * A sentence only the API could have produced, so "the server's message
 * replaced the browser's" is a thing a test can actually see. The double
 * answers the same `Missing \`title\`.` the browser says — which is the point
 * of the ported table, and useless for telling the two apart.
 */
const SERVER_SAYS = 'Missing `title`. The server checked this one.'

function serverRefusesTheSave(fields: Record<string, string>) {
  server.use(
    http.put(
      '/api/v1/projects/:project/envs/:env/documents/*',
      () =>
        HttpResponse.json(
          { error: 'validation_failed', message: 'Could not save the document.', fields },
          { status: 422 },
        ),
      { once: true },
    ),
  )
}

/** As `document.test.tsx` does it: through the view a keystroke would produce. */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

const saveButton = () => screen.getByRole('button', { name: 'Save' })
const problems = (name: string) => screen.findByRole('region', { name })

describe('schema problems in the JSON view', () => {
  it('says what the schema is missing while the document is still being typed', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')

    const list = await problems('1 problem')
    expect(within(list).getByRole('button')).toHaveTextContent('Missing `title`.')
    // Advisory: the server is the authority on what it will take, and a save
    // that cannot be attempted is a way of never finding out.
    await waitFor(() => expect(saveButton()).toBeEnabled())
  })

  it('says nothing while the text is not JSON at all', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi",')

    expect(await screen.findByText(/Unexpected end|Expected/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })

  it("lets the server's refusal replace the browser's guess, and no banner with it", async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')
    await problems('1 problem')
    serverRefusesTheSave({ 'content.title': SERVER_SAYS })
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await userEvent.click(saveButton())

    const list = await problems('1 problem')
    await waitFor(() => expect(list).toHaveTextContent(SERVER_SAYS))
    // The list is the refusal's home: a banner over it would say the same thing
    // twice, in the place that cannot point at the field.
    expect(screen.queryByRole('alert')).toBeNull()

    // And the next keystroke makes it the browser's answer again: what the
    // server refused is not what is on screen any more.
    retype(container, '{"subtitle": "Hi there"}')
    await waitFor(() =>
      expect(screen.getByRole('region', { name: '1 problem' })).not.toHaveTextContent(SERVER_SAYS),
    )
    expect(screen.getByRole('region', { name: '1 problem' })).toHaveTextContent('Missing `title`.')
  })

  it('still puts a refusal about a field of the form under that field', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')
    serverRefusesTheSave({ 'content.title': SERVER_SAYS, title: 'Give this document a title.' })
    await waitFor(() => expect(saveButton()).toBeEnabled())
    await userEvent.click(saveButton())

    expect(await screen.findByText('Give this document a title.')).toBeInTheDocument()
    expect(await problems('1 problem')).toHaveTextContent(SERVER_SAYS)
  })

  it('takes the cursor to the field a problem is about', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')
    const list = await problems('1 problem')
    await userEvent.click(within(list).getByRole('button'))

    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
    // The opening brace: the field it is about is the one that is not there.
    expect(view!.state.selection.main.head).toBe(0)
  })

  it("leaves a folder's own settings alone, which no schema describes", async () => {
    const { container } = await renderRoute(SETTINGS)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"defaultSchema": "hero"}')

    await waitFor(() => expect(saveButton()).toBeEnabled())
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })
})
