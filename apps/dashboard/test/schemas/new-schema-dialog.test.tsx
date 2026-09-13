import { describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { forEachDiagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { useSchemas } from '@/api/hooks/schemas'
import { NewSchemaDialog } from '@/components/schemas/new-schema-dialog'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderWithProviders } from '../render'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'
const COULD_NOT_SAVE = 'Could not save the document.'

/**
 * Replaces the editor's text the way `test/routes/document.test.tsx` does:
 * CodeMirror listens for DOM mutations jsdom never makes, so the change goes in
 * through the view it would have produced.
 *
 * From the document rather than from the render container, because the dialog
 * this editor is in is a portal: it is in the page, and not under the tree the
 * test rendered.
 */
function retype(text: string) {
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

/**
 * The dialog on a router of its own, with the environment's schema names read
 * the way its page read them.
 *
 * The Schemas page it used to hang off is the Components library now (§6.1),
 * and the library's New component asks for a name alone (§3.1) — so this
 * dialog has no screen until its editor half becomes the builder's JSON tab.
 * A harness rather than a rewrite of what is asserted below: every claim here
 * is about the dialog, and none of them was about the page it opened from.
 *
 * The trigger is drawn only once the names have arrived, so "a name the
 * environment already holds" is still checked against the API's own list
 * rather than against a list written into this file.
 */
function Harness() {
  const schemas = useSchemas(fx.project.slug, fx.environments[0].key)
  return (
    <>
      {schemas.isSuccess ? (
        <NewSchemaDialog
          project={fx.project}
          env={fx.environments[0].key}
          urlEnv={undefined}
          names={schemas.data.items.map((item) => item.name)}
        />
      ) : null}
      <Outlet />
    </>
  )
}

function renderHarness() {
  const root = createRootRoute({ component: Harness })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/', component: () => null }),
    // Wherever the dialog navigates to, so the address it lands on is real.
    createRoute({ getParentRoute: () => root, path: '$', component: () => null }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return { router, ...renderWithProviders(<RouterProvider router={router} />) }
}

/** The dialog open and its editor mounted. */
async function openDialog() {
  const rendered = renderHarness()
  await userEvent.click(await screen.findByRole('button', { name: 'New schema' }))
  const dialog = await screen.findByRole('dialog', { name: 'New schema' })
  await within(dialog).findByRole('textbox', { name: 'Schema' })
  return { ...rendered, dialog }
}

/**
 * Every lint marker the dialog's editor is holding.
 *
 * Out of the editor's own state rather than the DOM: jsdom lays nothing out, so
 * the decorations a marker draws have no boxes to be found by.
 */
function markersInTheDialog() {
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!
  const found: { from: number; to: number; message: string }[] = []
  forEachDiagnostic(view.state, (diagnostic, from, to) =>
    found.push({ from, to, message: diagnostic.message }),
  )
  return found.filter((marker) => marker.message !== '')
}

const nameField = () => screen.getByLabelText('Name')
const createButton = () => screen.getByRole('button', { name: 'Create schema' })

describe('creating a schema', () => {
  it('starts from the smallest schema that is worth anything', async () => {
    const { dialog } = await openDialog()

    expect(nameField()).toHaveValue('')
    const editor = within(dialog).getByRole('textbox', { name: 'Schema' })
    expect(editor).toHaveTextContent(/"type": "object"/)
    expect(editor).toHaveTextContent(/"additionalProperties": false/)
    expect(createButton()).toBeEnabled()
  })

  it('says how a name may be spelled, under the name', async () => {
    await openDialog()
    await userEvent.type(nameField(), 'Hero Banner')
    await userEvent.click(createButton())

    await waitFor(() => expect(nameField()).toHaveAccessibleDescription(/lowercase letters/i))
    expect(state.documents.has(documentId('_schemas/Hero Banner', 'en-US'))).toBe(false)
  })

  it('refuses a name the environment already holds, without asking the server', async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') seen.push(request.method)
    })

    await openDialog()
    await userEvent.type(nameField(), 'hero')
    await userEvent.click(createButton())

    await waitFor(() => expect(nameField()).toHaveAccessibleDescription(/already exists/i))
    expect(seen).toEqual([])
  })

  it('marks a body that is not a schema, and will not send it', async () => {
    const { dialog } = await openDialog()

    retype('{"type": "objekt"}')

    const problems = await within(dialog).findByRole('region', { name: 'Problems' })
    expect(problems).toHaveTextContent('type')
    await waitFor(() => expect(createButton()).toBeDisabled())
  })

  it('marks a mistake inside the schema, not only at its root', async () => {
    const { dialog } = await openDialog()

    retype('{"type": "object", "properties": {"a": {"type": "strng"}}}')

    const problems = await within(dialog).findByRole('region', { name: 'Problems' })
    expect(problems).toHaveTextContent('properties.a.type')
    expect(problems).toHaveTextContent(
      'Use one of: array, boolean, integer, null, number, object, string.',
    )
    await waitFor(() => expect(createButton()).toBeDisabled())
  })

  it('marks the problem in the text as well as listing it under the editor', async () => {
    await openDialog()

    retype('{"type": "object", "properties": {"a": {"type": "strng"}}}')

    // The list names a path; the marker is what makes it findable in sixteen
    // rems of text somebody is halfway through typing.
    await waitFor(() => expect(markersInTheDialog()).toHaveLength(1))
    const [marker] = markersInTheDialog()
    expect(marker.message).toBe(
      'Use one of: array, boolean, integer, null, number, object, string.',
    )
    // On the keyword it is about, which is the inner `"type"` rather than the
    // one at the root.
    expect(marker.from).toBeGreaterThan(1)
  })

  it('announces the count and not the rows, as the editor\u2019s own list does', async () => {
    const { dialog } = await openDialog()

    retype('{"type": "objekt", "properties": {"a": 5}}')

    const problems = await within(dialog).findByRole('region', { name: 'Problems' })
    const live = within(problems).getByRole('status')
    expect(live).toHaveTextContent('2 problems in this schema')
    // The rows are in the list, outside the region: fifty of them re-read on
    // every keystroke is how a screen reader makes an editor unusable.
    expect(live).not.toHaveTextContent('properties.a')
  })

  it('marks a property whose value is not a schema at all', async () => {
    const { dialog } = await openDialog()

    retype('{"type": "object", "properties": {"a": 5}}')

    const problems = await within(dialog).findByRole('region', { name: 'Problems' })
    expect(problems).toHaveTextContent('properties.a')
    expect(problems).toHaveTextContent('Must be an object or a boolean.')
    await waitFor(() => expect(createButton()).toBeDisabled())
  })

  it('will not send a body that is not JSON at all', async () => {
    await openDialog()

    retype('{"type": "object",')

    await waitFor(() => expect(createButton()).toBeDisabled())
  })

  it('clears the marks as soon as the body is a schema again', async () => {
    const { dialog } = await openDialog()

    retype('{"type": "objekt"}')
    await within(dialog).findByRole('region', { name: 'Problems' })

    retype('{"type": "object", "properties": {}}')
    await waitFor(() => expect(createButton()).toBeEnabled())
    expect(within(dialog).queryByRole('region', { name: 'Problems' })).toBeNull()
  })

  it('writes the schema in the project’s default locale and opens it', async () => {
    const { router } = await openDialog()
    await userEvent.type(nameField(), 'faq')
    await userEvent.click(createButton())

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/docs/_schemas/faq'))
    expect(state.documents.get(documentId('_schemas/faq', 'en-US'))).toMatchObject({
      type: 'json',
      content: { type: 'object', properties: {}, additionalProperties: false },
    })
  })

  it('puts what the server says about the body in the list with the rest', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: COULD_NOT_SAVE,
            fields: { 'content.type': 'Use one of the JSON Schema types.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { dialog } = await openDialog()
    await userEvent.type(nameField(), 'faq')
    await userEvent.click(createButton())

    const problems = await within(dialog).findByRole('region', { name: 'Problems' })
    expect(problems).toHaveTextContent('Use one of the JSON Schema types.')
    // Placed, so there is nothing left for the banner to say.
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })

  it('puts what the server says about the key under the name', async () => {
    const COLLIDES = 'A document already lives at _schemas/faq.'
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          { error: 'validation_failed', message: COULD_NOT_SAVE, fields: { key: COLLIDES } },
          { status: 422 },
        ),
      ),
    )
    await openDialog()
    await userEvent.type(nameField(), 'faq')
    await userEvent.click(createButton())

    await waitFor(() => expect(nameField()).toHaveAccessibleDescription(new RegExp(COLLIDES)))
  })
})
