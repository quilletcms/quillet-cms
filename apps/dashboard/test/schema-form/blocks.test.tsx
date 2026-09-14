import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/** `landing/spring`, whose `page` component holds the block list. */
const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

function schemaHolds(name: string, content: unknown) {
  const id = documentId(`_schemas/${name}`, 'en-US')
  state.documents.set(id, { ...state.documents.get(id)!, content })
}

/**
 * What `landing/spring` holds before anything opens it.
 *
 * The hash is re-derived rather than carried: the seeded row pins one, and a
 * row whose hash describes the body it *used* to have sends the double down its
 * "same bytes, no new version" path — which keeps the stored content, so an
 * edit that happens to hash back to the seeded value would assert nothing.
 */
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

/**
 * `hero` and `cta` with titles of their own, which is what the Add menu and
 * each block's legend say — the seeded bodies carry none, so a menu over them
 * would be named after the property rather than after the component.
 */
function titledBlocks() {
  schemaHolds('hero', {
    type: 'object',
    title: 'Hero',
    properties: { headline: { type: 'string' } },
    additionalProperties: false,
    'x-quillet': { order: ['headline'] },
  })
  schemaHolds('cta', {
    type: 'object',
    title: 'CTA',
    properties: { label: { type: 'string' } },
    additionalProperties: false,
    'x-quillet': { order: ['label'] },
  })
}

/** The `page` component, with whatever `sections` the test is about. */
function sectionsAre(sections: Record<string, unknown>) {
  schemaHolds('page', {
    type: 'object',
    title: 'Page',
    properties: { title: { type: 'string' }, sections },
    additionalProperties: false,
    'x-quillet': { order: ['title', 'sections'] },
  })
}

const BOTH = { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] } }

async function save(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
}

describe('a block list on the form', () => {
  it('offers a menu of the allowed components and writes _component', async () => {
    const user = userEvent.setup()
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({ title: 'Spring sale', sections: [] })
    await renderRoute(SPRING)

    await user.click(await screen.findByRole('button', { name: 'Add block' }))
    expect(screen.getByRole('menuitem', { name: 'Hero' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'CTA' }))

    const block = await screen.findByRole('group', { name: 'CTA, block 1 of 1' })
    await user.type(within(block).getByLabelText('label'), 'Questions?')
    await save(user)

    await waitFor(() =>
      expect(stored()).toMatchObject({ sections: [{ _component: 'cta', label: 'Questions?' }] }),
    )
  })

  it('draws each stored block as the component it says it is', async () => {
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({
      title: 'Spring sale',
      sections: [
        { _component: 'hero', headline: 'Everything is 20% off' },
        { _component: 'cta', label: 'Questions?' },
      ],
    })
    await renderRoute(SPRING)

    const first = await screen.findByRole('group', { name: 'Hero, block 1 of 2' })
    expect(within(first).getByLabelText('headline')).toHaveValue('Everything is 20% off')
    expect(screen.getByRole('group', { name: 'CTA, block 2 of 2' })).toBeInTheDocument()
  })

  it('reorders blocks with Alt and an arrow, announced and refocused', async () => {
    const user = userEvent.setup()
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({
      title: 'Spring sale',
      sections: [
        { _component: 'hero', headline: 'Everything is 20% off' },
        { _component: 'cta', label: 'Questions?' },
      ],
    })
    await renderRoute(SPRING)

    const handle = within(
      await screen.findByRole('group', { name: 'CTA, block 2 of 2' }),
    ).getByRole('button', { name: 'Move block 2' })
    handle.focus()
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(screen.getByText('CTA moved to position 1 of 2.')).toBeInTheDocument()
    expect(
      within(screen.getByRole('group', { name: 'CTA, block 1 of 2' })).getByRole('button', {
        name: 'Move block 1',
      }),
    ).toHaveFocus()

    await save(user)
    await waitFor(() =>
      expect(stored().sections).toMatchObject([{ _component: 'cta' }, { _component: 'hero' }]),
    )
  })

  it('confirms a block removal, naming which block', async () => {
    const user = userEvent.setup()
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({
      title: 'Spring sale',
      sections: [
        { _component: 'hero', headline: 'Everything is 20% off' },
        { _component: 'cta', label: 'Questions?' },
      ],
    })
    await renderRoute(SPRING)

    const block = await screen.findByRole('group', { name: 'Hero, block 1 of 2' })
    await user.click(within(block).getByRole('button', { name: 'Remove block 1' }))
    const dialog = screen.getByRole('dialog', { name: 'Remove this block?' })
    expect(within(dialog).getByText('Remove the Hero block at position 1?')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await save(user)
    await waitFor(() =>
      expect(stored().sections).toMatchObject([{ _component: 'cta', label: 'Questions?' }]),
    )
  })

  it('says a block list is full at maxItems', async () => {
    titledBlocks()
    sectionsAre({ type: 'array', items: { oneOf: [{ $ref: 'cta' }] }, maxItems: 1 })
    documentHolds({ title: 'Spring sale', sections: [{ _component: 'cta', label: 'x' }] })
    await renderRoute(SPRING)

    const add = await screen.findByRole('button', { name: 'Add block' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('This list holds at most 1 block.')).toBeInTheDocument()
  })

  it('shows a menu of one without a special case', async () => {
    const user = userEvent.setup()
    titledBlocks()
    sectionsAre({ type: 'array', items: { oneOf: [{ $ref: 'cta' }] } })
    documentHolds({ title: 'Spring sale', sections: [] })
    await renderRoute(SPRING)

    await user.click(await screen.findByRole('button', { name: 'Add block' }))
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })

  it('places a 422 about one block under that block’s field', async () => {
    const user = userEvent.setup()
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({
      title: 'Spring sale',
      sections: [
        { _component: 'hero', headline: 'Everything is 20% off' },
        { _component: 'cta', label: 'Questions?' },
      ],
    })
    await renderRoute(SPRING)

    const second = await screen.findByRole('group', { name: 'CTA, block 2 of 2' })
    await user.type(within(second).getByLabelText('label'), '!')
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: { 'content.sections.1.label': 'Missing `label`.' },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )
    await save(user)

    const box = within(
      await screen.findByRole('group', { name: 'CTA, block 2 of 2' }),
    ).getByLabelText('label')
    await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'))
    expect(document.getElementById(box.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Missing `label`.',
    )
  })

  it('shows a block whose component the list no longer allows, rather than dropping it', async () => {
    titledBlocks()
    sectionsAre(BOTH)
    documentHolds({
      title: 'Spring sale',
      sections: [{ _component: 'faq', question: 'Why?' }],
    })
    await renderRoute(SPRING)

    expect(
      await screen.findByText('This block is a `faq`, which this list no longer allows.'),
    ).toBeInTheDocument()
  })
})
