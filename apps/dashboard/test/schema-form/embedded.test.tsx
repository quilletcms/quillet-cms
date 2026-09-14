import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

/** `landing/spring`, the instance bound to `page` by its own row. */
const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

/** Replaces a component's body, keeping every binding that names it. */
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

/** What it holds now, which is what a save stored. */
function stored(): Record<string, unknown> {
  return state.documents.get(documentId('landing/spring', 'en-US'))!.content as Record<
    string,
    unknown
  >
}

/**
 * A `page` that embeds `hero`, which embeds `cta`: two `$ref` edges, so a
 * fieldset inside a fieldset is what the form has to draw.
 */
function pageEmbedsHero() {
  schemaHolds('hero', {
    type: 'object',
    title: 'Hero',
    properties: { headline: { type: 'string' }, cta: { $ref: 'cta' } },
    additionalProperties: false,
    'x-quillet': { order: ['headline', 'cta'] },
  })
  schemaHolds('cta', {
    type: 'object',
    title: 'CTA',
    properties: { label: { type: 'string' } },
    additionalProperties: false,
    'x-quillet': { order: ['label'] },
  })
  schemaHolds('page', {
    type: 'object',
    title: 'Page',
    properties: { title: { type: 'string' }, hero: { $ref: 'hero' } },
    additionalProperties: false,
    'x-quillet': { order: ['title', 'hero'] },
  })
}

/** The save, once the draft has something to save. */
async function save(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
}

describe('an embedded component on the form', () => {
  it('draws it as a fieldset of its own fields', async () => {
    pageEmbedsHero()
    documentHolds({ title: 'Spring sale', hero: { headline: 'Hi', cta: { label: 'Go' } } })
    await renderRoute(SPRING)

    const hero = await screen.findByRole('group', { name: 'hero' })
    expect(within(hero).getByLabelText('headline')).toHaveValue('Hi')
    // And the cta inside it, one level further in.
    const cta = within(hero).getByRole('group', { name: 'cta' })
    expect(within(cta).getByLabelText('label')).toHaveValue('Go')
  })

  it('writes an edit into the body at the embedded path', async () => {
    const user = userEvent.setup()
    pageEmbedsHero()
    documentHolds({ title: 'Spring sale', hero: { headline: 'Hi' } })
    await renderRoute(SPRING)

    const hero = await screen.findByRole('group', { name: 'hero' })
    await user.clear(within(hero).getByLabelText('headline'))
    await user.type(within(hero).getByLabelText('headline'), 'Hello')
    await save(user)

    await waitFor(() => expect(stored()).toMatchObject({ hero: { headline: 'Hello' } }))
  })

  it('takes the property off the body when the last field inside it is cleared', async () => {
    const user = userEvent.setup()
    pageEmbedsHero()
    documentHolds({ title: 'Spring sale', hero: { headline: 'Hi' } })
    await renderRoute(SPRING)

    const hero = await screen.findByRole('group', { name: 'hero' })
    await user.clear(within(hero).getByLabelText('headline'))
    await save(user)

    await waitFor(() => expect(stored()).not.toHaveProperty('hero'))
  })

  it('puts a 422 about an embedded field under that field', async () => {
    const user = userEvent.setup()
    pageEmbedsHero()
    documentHolds({ title: 'Spring sale', hero: { headline: 'Hi', cta: { label: 'Go' } } })
    await renderRoute(SPRING)

    const hero = await screen.findByRole('group', { name: 'hero' })
    await user.type(within(hero).getByLabelText('headline'), '!')
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: { 'content.hero.cta.label': 'Missing `label`.' },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )
    await save(user)

    const cta = within(await screen.findByRole('group', { name: 'hero' })).getByRole('group', {
      name: 'cta',
    })
    const box = within(cta).getByLabelText('label')
    await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'))
    expect(document.getElementById(box.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Missing `label`.',
    )
  })
})
