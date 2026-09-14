import { describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { MAX_SCHEMAS } from '@/components/editor/use-document-schema'
import { viewStorageKey } from '@/components/editor/use-view-choice'
import { fx } from '../msw/fixtures'
import { preferJsonView, renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/** `landing/hero`, which the folder binds to the simple `hero` schema. */
const HERO = '/p/acme/content/landing/hero?locale=en-US'

/** A schema that composes another by name, and the one it names. */
const COMPOSES = {
  type: 'object',
  properties: { block: { $ref: 'base' } },
}
const BASE = { type: 'object', properties: { label: { type: 'string' } } }

/** A schema a form cannot be generated from: a list of objects. */
const NOT_SIMPLE = {
  type: 'object',
  properties: { rows: { type: 'array', items: { type: 'object', properties: {} } } },
}

const REASON = 'Arrays of objects are not editable as a form yet.'

/** Replaces the schema `landing/hero` answers to, keeping the binding. */
function bindTo(content: unknown) {
  const key = '_schemas/hero'
  const schema = state.documents.get(documentId(key, 'en-US'))!
  state.documents.set(documentId(key, 'en-US'), { ...schema, content })
}

/** Adds a schema to the environment, under the name a `$ref` would use. */
function schemaNamed(name: string, content: unknown) {
  const key = `_schemas/${name}`
  state.documents.set(documentId(key, 'en-US'), fx.documentView({ key, title: null, content }))
}

/**
 * Holds one schema's body back until the returned function is called.
 *
 * Returning nothing from a resolver hands the request on to the next matching
 * handler, so this delays the seeded answer rather than replacing it: the test
 * is about the window between two fetches, not about a different body.
 */
function holdBack(name: string): { release: () => void; requests: () => number } {
  let release = () => {}
  let requests = 0
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  server.use(
    http.get('/api/v1/projects/:project/envs/:env/documents/*', async ({ request }) => {
      if (!new URL(request.url).pathname.endsWith(`_schemas/${name}`)) return undefined
      requests += 1
      await held
      return undefined
    }),
  )
  // `requests` is how a test knows the hold is in force — the closure has
  // asked and is waiting — rather than guessing at it with a timer.
  return { release, requests: () => requests }
}

/** Gives the document a body of its own, before anything opens it. */
function documentHolds(content: unknown) {
  const id = documentId('landing/hero', 'en-US')
  state.documents.set(id, fx.documentView({ ...state.documents.get(id)!, content }))
}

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

/** As the other editor tests do it: through the view a keystroke would produce. */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

const tab = (name: string) => screen.getByRole('tab', { name })
const jsonText = () => screen.getByRole('textbox', { name: 'Document content' }).textContent ?? ''

describe('a document whose schema a form can be generated from', () => {
  it('opens as a form, showing what the body holds', async () => {
    await renderRoute(HERO)

    expect(await screen.findByRole('textbox', { name: 'title' })).toHaveValue('Hello')
    // The label the schema gave it, not the property name.
    expect(screen.getByRole('textbox', { name: 'Subtitle' }).tagName).toBe('TEXTAREA')
    // One view at a time: the text is not on screen while the form is.
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
  })

  it('shows an edit made in the form in the JSON view, and the other way round', async () => {
    const { container } = await renderRoute(HERO)

    await userEvent.type(await screen.findByRole('textbox', { name: 'title' }), ' there')
    await userEvent.click(tab('JSON'))

    await screen.findByRole('textbox', { name: 'Document content' })
    expect(jsonText()).toContain('Hello there')

    // And an edit to the text is what the form is showing when it comes back.
    retype(container, '{"title": "Rewritten", "subtitle": "Below it"}')
    await userEvent.click(tab('Form'))

    expect(await screen.findByRole('textbox', { name: 'title' })).toHaveValue('Rewritten')
    expect(screen.getByRole('textbox', { name: 'Subtitle' })).toHaveValue('Below it')
  })

  it('leaves the fields the schema never mentioned alone', async () => {
    documentHolds({ title: 'Hello', extra: [1, 2] })
    await renderRoute(HERO)

    await userEvent.type(await screen.findByRole('textbox', { name: 'title' }), '!')
    await userEvent.click(tab('JSON'))

    await screen.findByRole('textbox', { name: 'Document content' })
    expect(jsonText()).toContain('extra')
  })

  it('says what the schema is missing under the field it is missing from', async () => {
    await renderRoute(HERO)

    await userEvent.clear(await screen.findByRole('textbox', { name: 'title' }))

    const box = screen.getByRole('textbox', { name: 'title' })
    await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'))
    const describedBy = box.getAttribute('aria-describedby')!
    expect(document.getElementById(describedBy)).toHaveTextContent('Missing `title`.')
    // Under the field is the whole point: there is no list repeating it below.
    expect(screen.queryByRole('region', { name: /problem/ })).toBeNull()
  })

  it("puts the server's refusal under the same field", async () => {
    await renderRoute(HERO)

    await userEvent.type(await screen.findByRole('textbox', { name: 'title' }), '!')
    serverRefusesTheSave({ 'content.title': 'The server would not have this one.' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    const box = await screen.findByRole('textbox', { name: 'title' })
    await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'))
    const describedBy = box.getAttribute('aria-describedby')!
    expect(document.getElementById(describedBy)).toHaveTextContent(
      'The server would not have this one.',
    )
  })

  it('will not go back to the form while the text is not JSON', async () => {
    preferJsonView('landing/hero')
    const { container } = await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": ')

    await waitFor(() => expect(tab('Form')).toHaveAttribute('aria-disabled', 'true'))
    expect(tab('Form')).toHaveAttribute('aria-description', 'Fix the JSON first.')
    await userEvent.click(tab('Form'))
    expect(screen.getByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
  })
})

describe('a problem the form has nowhere to put', () => {
  /** Where this document's remembered view would be written. */
  const REMEMBERED = viewStorageKey(fx.project.slug, fx.environments[0].key, 'landing/hero')

  it('takes somebody to the text without making the text their default', async () => {
    // A key the schema closes the door on, so the problem is about the body
    // rather than about any field the form drew.
    documentHolds({ title: 'Hello', extra: 1 })
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'title' })

    const list = await screen.findByRole('region', { name: '1 problem' })
    await userEvent.click(within(list).getByRole('button'))

    // The text, because that is where the mistake can be seen and fixed.
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
    // And only for now: a one-off gesture is not somebody choosing to open
    // this document in the escape hatch for ever.
    expect(window.localStorage.getItem(REMEMBERED)).toBeNull()
  })

  it('still remembers the view somebody actually chose', async () => {
    await renderRoute(HERO)
    await screen.findByRole('textbox', { name: 'title' })

    await userEvent.click(tab('JSON'))

    await waitFor(() => expect(window.localStorage.getItem(REMEMBERED)).toBe('json'))
  })
})

describe('a schema made of another schema', () => {
  it('says nothing at all until the one it is made of has arrived', async () => {
    schemaNamed('base', BASE)
    bindTo(COMPOSES)
    const { release } = holdBack('base')

    await renderRoute(HERO)
    await screen.findByRole('status', { name: 'Loading the editor' })

    // The closure is still in flight, so there is no verdict to show — and in
    // particular not the one about composing, which would be wrong twice: it
    // blames the schema, and it is taken back a moment later.
    expect(screen.queryByText(/compose other schemas/)).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Form' })).toBeNull()

    act(() => release())

    // And once it lands, the form it was always going to be.
    const group = await screen.findByRole('group', { name: 'block' })
    expect(within(group).getByRole('textbox', { name: 'label' })).toBeInTheDocument()
  })
})

describe('the way into the form view', () => {
  // The body used to be on screen while the schema that decides the view was
  // still in flight — so a document that opens as a form mounted the JSON
  // editor first, fetched its chunk, drew it and threw it away. One skeleton,
  // and the editor the document actually opens in.
  it('draws one skeleton while the schema is in flight, and no editor it will throw away', async () => {
    const held = holdBack('hero')
    const { container } = await renderRoute(HERO)

    await screen.findByRole('status', { name: 'Loading the editor' })
    // The schema has been asked for and is being held, so this is the window
    // the old editor drew the text in. The wait after it is a negative one —
    // the editor's chunk is not a request anybody can count, and it lands in
    // well under this — so it can only ever false-pass, never false-fail:
    // loosening it is the wrong direction, and the `.cm-editor` assertion
    // after the release is the claim that cannot be faked.
    await waitFor(() => expect(held.requests()).toBe(1))
    await expect(
      screen.findByRole('textbox', { name: 'Document content' }, { timeout: 300 }),
    ).rejects.toThrow()
    expect(container.querySelector('.cm-editor')).toBeNull()

    act(() => held.release())

    expect(await screen.findByRole('textbox', { name: 'title' })).toHaveValue('Hello')
    expect(screen.queryByRole('status', { name: 'Loading the editor' })).toBeNull()
    expect(container.querySelector('.cm-editor')).toBeNull()
  })

  // A schema nobody can read is not one still on its way: the text is what the
  // person came to edit, and it is there, with the banner beside it.
  it('gives up the skeleton for the text the moment the schema fails to load', async () => {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (!new URL(request.url).pathname.endsWith('_schemas/hero')) return undefined
        return HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
      }),
    )
    await renderRoute(HERO)

    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('status', { name: 'Loading the editor' })).toBeNull()
    expect(await screen.findByRole('alert')).toHaveTextContent(/validation is off/)
  })
})

describe('a schema that reaches more schemas than the editor will fetch', () => {
  // Nothing failed and nothing is still coming, so this must not be a
  // skeleton for ever: the text, a sentence saying why there is no form and
  // the checking is partial, and a Save that still works.
  it('falls through to the text, says so, and leaves Save available', async () => {
    // One schema per property, each a form could draw on its own: the bound
    // counts `hero`, so the last of them is one the closure never asks for —
    // and a reference that is neither there nor failed is, to the form's
    // analysis, one still on its way.
    const properties: Record<string, unknown> = {}
    for (let n = 1; n <= MAX_SCHEMAS; n += 1) {
      properties[`part${n}`] = { $ref: `part-${n}` }
      schemaNamed(`part-${n}`, { type: 'object', properties: { label: { type: 'string' } } })
    }
    bindTo({ type: 'object', properties })
    const { container } = await renderRoute(HERO)

    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('status', { name: 'Loading the editor' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Form' })).toBeNull()
    expect(await screen.findByRole('alert')).toHaveTextContent(`more than ${MAX_SCHEMAS} schemas`)

    retype(container, '{"title": "Hi"}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
  })
})

describe('a schema with nothing in it', () => {
  it('opens as the text, because a form of no fields is a blank screen', async () => {
    bindTo({ type: 'object', properties: {} })
    await renderRoute(HERO)

    await screen.findByRole('textbox', { name: 'Document content' })
    // Simple, so the tab is offered — just not the one the document opens in.
    expect(await screen.findByRole('tab', { name: 'Form' })).not.toHaveAttribute('aria-disabled')
  })
})

describe('a document whose schema a form cannot be generated from', () => {
  it('stays in the JSON view and says why in one sentence', async () => {
    bindTo(NOT_SIMPLE)
    await renderRoute(HERO)

    await screen.findByRole('textbox', { name: 'Document content' })
    // Awaited: the toggle only exists once the schema it describes has arrived.
    expect(await screen.findByRole('tab', { name: 'Form' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(tab('Form')).toHaveAttribute('aria-description', REASON)
    expect(screen.getByText(REASON)).toBeInTheDocument()
  })
})

describe('the documents that have no second view at all', () => {
  it('offers no toggle where there is no schema to generate one from', async () => {
    await renderRoute('/p/acme/content/docs/intro?locale=en-US')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('tablist', { name: 'Document view' })).toBeNull()
  })

  it("offers no toggle for a folder's settings, which no schema describes", async () => {
    await renderRoute('/p/acme/content/landing/_index?locale=en-US')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('tablist', { name: 'Document view' })).toBeNull()
  })

  it('offers no toggle for a schema, which is a schema rather than something one describes', async () => {
    await renderRoute('/p/acme/content/_schemas/hero?locale=en-US')
    await screen.findByRole('textbox', { name: 'Document content' })
    expect(screen.queryByRole('tablist', { name: 'Document view' })).toBeNull()
  })
})
