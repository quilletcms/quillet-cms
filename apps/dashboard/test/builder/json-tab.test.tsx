import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { forEachDiagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import { server } from '../msw/server'
import { renderRoute } from '../render'
import { builderPath, give, HERO, retype } from './world'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'

/**
 * Every lint marker the editor is holding.
 *
 * Out of the editor's own state rather than the DOM: jsdom lays nothing out, so
 * the decorations a marker draws have no boxes to be found by.
 */
function markers() {
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!
  const found: { from: number; to: number; message: string }[] = []
  forEachDiagnostic(view.state, (diagnostic, from, to) =>
    found.push({ from, to, message: diagnostic.message }),
  )
  return found.filter((marker) => marker.message !== '')
}

/** The builder open on `hero`, in its JSON tab, with the editor mounted. */
async function openJson() {
  give('hero', HERO)
  const user = userEvent.setup()
  const rendered = await renderRoute(builderPath('hero'))
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  const editor = await screen.findByRole('textbox', { name: 'Component' })
  return { user, editor, ...rendered }
}

describe('the component as JSON', () => {
  it('says what the text is and who has the final word', async () => {
    await openJson()

    expect(
      screen.getByText(
        /This is the component's JSON Schema, which is what the API stores and the CLI pulls\./,
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(/the server has the final word/)).toBeInTheDocument()
  })

  it('checks the text against the meta-schema as somebody types, and marks it', async () => {
    await openJson()

    retype('{"type":"object","properties":{"a":{"type":"strng"}}}')

    const problems = await screen.findByRole('region', { name: 'Problems' })
    expect(within(problems).getByText(/properties\.a\.type/)).toBeInTheDocument()
    expect(within(problems).getByText(/Use one of: array, boolean/)).toBeInTheDocument()
    // The list names a path; the marker is what makes it findable in the text.
    await waitFor(() => expect(markers()).toHaveLength(1))
    // On the keyword it is about, which is the inner `"type"` rather than the
    // one at the root.
    expect(markers()[0].from).toBeGreaterThan(1)
  })

  it('marks a property whose value is not a schema at all', async () => {
    await openJson()

    retype('{"type":"object","properties":{"a":5}}')

    const problems = await screen.findByRole('region', { name: 'Problems' })
    expect(within(problems).getByText(/properties\.a/)).toBeInTheDocument()
    expect(within(problems).getByText(/Must be an object or a boolean\./)).toBeInTheDocument()
  })

  it('announces the count and not the rows', async () => {
    await openJson()

    retype('{"type":"objekt","properties":{"a":5}}')

    const problems = await screen.findByRole('region', { name: 'Problems' })
    const live = within(problems).getByRole('status')
    expect(live).toHaveTextContent('2 problems in this component')
    // The rows are in the list, outside the region: fifty of them re-read on
    // every keystroke is how a screen reader makes an editor unusable.
    expect(live).not.toHaveTextContent('properties.a')
  })

  it('clears the marks as soon as the body is a component again', async () => {
    await openJson()

    retype('{"type":"objekt"}')
    await screen.findByRole('region', { name: 'Problems' })

    retype('{"type":"object","properties":{}}')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Problems' })).toBeNull())
  })

  it('puts the cursor on the line when a problem row is pressed', async () => {
    const { user, editor } = await openJson()

    retype('{"type":"object","properties":{"a":{"type":"strng"}}}')
    const problems = await screen.findByRole('region', { name: 'Problems' })
    await user.click(within(problems).getByRole('button', { name: /properties\.a\.type/ }))

    expect(editor).toHaveFocus()
  })

  it('keeps Save available with problems, because the server decides', async () => {
    await openJson()

    retype('{"type":"object","properties":{"a":{"type":"strng"}}}')
    await screen.findByRole('region', { name: 'Problems' })

    // Ruling R10: the meta-schema is advice. A component the browser's
    // validator has an opinion about is not one the API necessarily refuses.
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled')
  })

  it('lists what the server said about the body with the rest', async () => {
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.$defs.thing': 'Unknown keyword `$defs`.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { user } = await openJson()

    retype('{"type":"object","properties":{},"$defs":{"thing":{}}}')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const problems = await screen.findByRole('region', { name: 'Problems' })
    expect(within(problems).getByText(/Unknown keyword `\$defs`\./)).toBeInTheDocument()
  })

  it('lists a refusal about a field the builder has a control for, rather than placing it', async () => {
    // `placeBuilderProblems` puts a message under the control its path names,
    // which is right about a save from the *builder* and wrong about a save
    // from here: the model is whatever was left behind when somebody crossed
    // over, and the builder panel is not even on screen to hold a message.
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.properties.headline.maxLength': 'Use a maximum above 0.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { user } = await openJson()

    retype('{"type":"object","properties":{"headline":{"type":"string","maxLength":0}}}')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const problems = await screen.findByRole('region', { name: 'Problems' })
    expect(within(problems).getByText(/Use a maximum above 0\./)).toBeInTheDocument()
    // And the banner says there was something it could not place, which is
    // what sends the person to the text that has it.
    expect(await screen.findByText('Could not save this component')).toBeInTheDocument()
  })

  it('will not send a body that is not JSON at all', async () => {
    const sent: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') sent.push(request.url)
    })
    const { user } = await openJson()

    retype('{"type": "object",')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Could not save this component')).toBeInTheDocument()
    expect(sent).toEqual([])
  })
})
