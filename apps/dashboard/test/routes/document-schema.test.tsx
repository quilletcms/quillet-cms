import { beforeEach, describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { forEachDiagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { preferJsonView, renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/** `landing/hero`, which the folder binds to the `hero` schema. */
const HERO = '/p/acme/content/landing/hero?locale=en-US'

/** A folder's settings: a body with rules in it, which no schema describes. */
const SETTINGS = '/p/acme/content/landing/_index?locale=en-US'

/** A schema's own body, which is a schema and not something a schema describes. */
const SCHEMA = '/p/acme/content/_schemas/hero?locale=en-US'

/**
 * Three schemas that name each other — `page` → `block` → `icon` → `page` —
 * and a document bound to the first of them.
 *
 * `icon` is two hops away and reachable only through `block`, so a body refused
 * by it proves the closure was followed rather than the named schema fetched;
 * the way back to `page` proves following it terminates.
 */
function aComposedSchema() {
  const schemas: [string, unknown][] = [
    [
      'page',
      {
        type: 'object',
        properties: { title: { type: 'string' }, block: { $ref: 'block' } },
        required: ['title'],
      },
    ],
    ['block', { type: 'object', properties: { icon: { $ref: 'icon' } } }],
    [
      'icon',
      {
        type: 'object',
        properties: { name: { type: 'string' }, parent: { $ref: 'page' } },
        required: ['name'],
      },
    ],
  ]
  for (const [name, content] of schemas) {
    const key = `_schemas/${name}`
    state.documents.set(documentId(key, 'en-US'), fx.documentView({ key, title: null, content }))
  }
  const document = state.documents.get(documentId('landing/hero', 'en-US'))!
  state.documents.set(documentId('landing/hero', 'en-US'), { ...document, schema: 'page' })
}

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

/**
 * Every test here is about the text, the parse or the draft, and
 * `landing/hero` is bound to a simple schema — so it would open as a form.
 */
beforeEach(() => preferJsonView('landing/hero'))

describe('schema problems in the JSON view', () => {
  it('says what the schema is missing while the document is still being typed', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')

    const list = await problems('1 problem')
    expect(within(list).getByRole('button')).toHaveTextContent('Missing `title`.')
    // Advisory: the server is the authority on what it will take, and a save
    // that cannot be attempted is a way of never finding out.
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
  })

  it('says nothing while the text is not JSON at all', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi",')

    expect(
      await screen.findByText(
        'The document ends before it is finished — a bracket or brace is still open.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })

  it("lets the server's refusal replace the browser's guess, and no banner with it", async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')
    await problems('1 problem')
    serverRefusesTheSave({ 'content.title': SERVER_SAYS })
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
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
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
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

    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })
})

describe('a schema that composes other schemas', () => {
  it('follows the references and reports what the deepest one says', async () => {
    aComposedSchema()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hi", "block": {"icon": {}}}')

    const list = await problems('1 problem')
    expect(within(list).getByRole('button')).toHaveTextContent('block.icon.name')
    expect(list).toHaveTextContent('Missing `name`.')
  })
})

describe('what is never checked in the browser', () => {
  it("leaves a schema's own body alone: it is a schema, not something a schema describes", async () => {
    const { container } = await renderRoute(SCHEMA)
    await screen.findByRole('textbox', { name: 'Document content' })

    // A body that would fail every schema in the environment, and is a
    // perfectly good schema.
    retype(container, '{"type": "object"}')

    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })
})

describe('a bound schema that cannot be loaded', () => {
  /** The schema this document answers to, answering with a 500 every time. */
  function theSchemaIsUnreachable() {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (!new URL(request.url).pathname.endsWith('_schemas/hero')) return undefined
        return HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
      }),
    )
  }

  it('says so, keeps the text editable, and offers to try again', async () => {
    theSchemaIsUnreachable()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    // Absence and failure look identical inside the closure, so without this
    // the editor waits for a body that is never coming: no toggle, no
    // sentence, and nothing on screen saying the document's own schema could
    // not be read.
    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('hero')
    expect(banner).toHaveTextContent(/validation is off/i)

    // And the document is still a document: the text is there, and a save is
    // still the way to find out what the server thinks.
    retype(container, '{"title": "Hi"}')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })

  it('still checks what it can when only a schema two hops away is unreachable', async () => {
    aComposedSchema()
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (!new URL(request.url).pathname.endsWith('_schemas/icon')) return undefined
        return HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
      }),
    )
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    // The bound schema itself arrived, so validation is on and a missing
    // `title` is still reported; the banner names the one that is missing and
    // must not claim that nothing is being checked.
    retype(container, '{"block": {}}')
    await screen.findByText('Missing `title`.')
    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('icon')
    expect(banner).toHaveTextContent(/not checked until it loads/i)
    expect(banner).not.toHaveTextContent(/validation is off/i)
  })

  it('checks the document again once the schema arrives', async () => {
    theSchemaIsUnreachable()
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })
    const banner = await screen.findByRole('alert')
    // Beside the live region rather than inside it: an alert that held the
    // button would announce "Retry" every time it mounted.
    expect(within(banner).queryByRole('button')).toBeNull()

    // The seeded schema, once the failure is out of the way.
    server.resetHandlers()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    retype(container, '{"subtitle": "Hi"}')
    expect(await problems('1 problem')).toHaveTextContent('Missing `title`.')
  })
})

describe('a refusal that has been dealt with', () => {
  it('stops being shown once a save lands', async () => {
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"subtitle": "Hi"}')
    serverRefusesTheSave({ 'content.title': SERVER_SAYS })
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await waitFor(() =>
      expect(screen.getByRole('region', { name: '1 problem' })).toHaveTextContent(SERVER_SAYS),
    )

    // The same body, saved again and taken this time — because the rule moved
    // in between: somebody dropped `required` from the schema, which is the
    // one way an unchanged body gets accepted by a server that measures every
    // save. The refusal was about a save that has since happened, and the
    // server's sentence is not on screen any more. Narrower than it was: with
    // `required` gone the browser's own problem goes too, so this no longer
    // shows the server's refusal clearing while a client-side one stays.
    state.documents.get(documentId('_schemas/hero', 'en-US'))!.content = {
      ...structuredClone(fx.heroSchema),
      required: [],
    }
    await userEvent.click(saveButton())
    await screen.findByText('Saved.')
    expect(screen.queryByText(SERVER_SAYS)).toBeNull()
  })
})

/** `landing/hero` in a locale that inherits from `en-US`. */
const HERO_DE = '/p/acme/content/landing/hero?locale=de-DE'

/** Every lint marker the editor is holding, in document order. */
function markersIn(container: HTMLElement) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  const found: { from: number; to: number; message: string }[] = []
  if (view)
    forEachDiagnostic(view.state, (d, from, to) => found.push({ from, to, message: d.message }))
  return found
}

/**
 * A translation is measured on the body a reader gets — its fields over the
 * default locale's — and a failure the translation did not cause says which
 * locale it came from (Q22, ruling 14). The same rule the API and the double
 * apply to the save, asked a keystroke at a time.
 */
describe('schema problems in a translation', () => {
  beforeEach(() => {
    state.documents.set(
      documentId('landing/hero', 'de-DE'),
      fx.documentView({ locale: 'de-DE', title: 'Held', content: {} }),
    )
  })

  it('does not report a required field the default locale supplies', async () => {
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })
    // Something to wait on: the default locale has arrived when its panel has.
    await screen.findByRole('region', { name: 'Inherited fields' })

    retype(container, '{}')

    // `en-US` has `title`, so the page a reader gets has it too — which is exactly
    // the document "Start the translation" creates.
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
    expect(markersIn(container)).toEqual([])
  })

  it('names the locale a missing field would have come from', async () => {
    state.documents.get(documentId('landing/hero', 'en-US'))!.content = { subtitle: 'Hi' }
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    const list = await problems('1 problem')
    const row = within(list).getByRole('button')
    expect(row).toHaveTextContent('title')
    expect(row).toHaveTextContent('Inherited from en-US: Missing `title`.')

    // And the same sentence in the text, at the nearest place to put the field.
    await waitFor(() => expect(markersIn(container)).toHaveLength(1))
    const [marker] = markersIn(container)
    expect(marker.message).toBe('Inherited from en-US: Missing `title`.')
    expect(marker.from).toBe(0)
    expect(marker.to).toBe(1)
  })

  it('reports a field the translation itself gets wrong in plain words', async () => {
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": 7}')

    const list = await problems('1 problem')
    expect(within(list).getByRole('button')).toHaveTextContent('Must be a string.')
    expect(list).not.toHaveTextContent('Inherited from')
  })

  it('checks the raw draft when there is no default-locale document at all', async () => {
    state.documents.delete(documentId('landing/hero', 'en-US'))
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{}')

    const list = await problems('1 problem')
    expect(within(list).getByRole('button')).toHaveTextContent('Missing `title`.')
    expect(list).not.toHaveTextContent('Inherited from')
  })

  it('checks nothing while the default locale cannot be loaded', async () => {
    // Anything but a 404 is not an answer about `en-US`: a `{}` draft would be
    // fine over an `en-US` that has `title` and refused over one that lacks it,
    // and the one sentence that is certainly wrong is the raw body's.
    let failed = 0
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (new URL(request.url).searchParams.get('locale') !== 'en-US') return undefined
        failed += 1
        return HttpResponse.json(
          { error: 'internal', message: 'Something went wrong.' },
          { status: 500 },
        )
      }),
    )
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })
    await waitFor(() => expect(failed).toBeGreaterThan(0))

    retype(container, '{"subtitle": "Hi"}')

    // The draft is dirty — the editor has done its work on the keystroke.
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
    expect(screen.queryByText(/Inherited from en-US/)).toBeNull()
    expect(markersIn(container)).toEqual([])
  })

  it("lets the server's refusal replace the browser's, path for path", async () => {
    state.documents.get(documentId('landing/hero', 'en-US'))!.content = { subtitle: 'Hi' }
    await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })
    await problems('1 problem')

    serverRefusesTheSave({ 'content.title': SERVER_SAYS })
    // Nothing is dirty, so the save has to be earned: a metadata change is the
    // one that leaves the body — and the browser's problem about it — alone.
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), '!')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    const list = await problems('1 problem')
    await waitFor(() => expect(list).toHaveTextContent(SERVER_SAYS))
    expect(list).not.toHaveTextContent('Inherited from')
  })
})
