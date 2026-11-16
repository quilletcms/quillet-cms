import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

/** A `page` whose one extra property is a link. */
function pageHasLink() {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: {
        title: { type: 'string' },
        cta: { type: 'object', 'x-quillet': { widget: 'link' } },
      },
      additionalProperties: false,
      'x-quillet': { order: ['title', 'cta'] },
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

async function openLink(content: unknown = { title: 'Spring sale' }) {
  pageHasLink()
  documentHolds(content)
  await renderRoute(SPRING)
  return screen.findByRole('group', { name: 'cta' })
}

describe('a link field', () => {
  it('offers a web address or a document, and exactly one of them', async () => {
    const user = userEvent.setup()
    const group = await openLink()

    expect(within(group).getByRole('radio', { name: 'A web address' })).toBeChecked()
    expect(within(group).queryByRole('combobox', { name: 'Document' })).toBeNull()

    await user.type(within(group).getByLabelText('Label'), 'Shop now')
    await user.type(within(group).getByLabelText('Address'), 'https://shop.example/sale')
    await save(user)

    await waitFor(() =>
      expect(stored()).toMatchObject({
        cta: { label: 'Shop now', href: 'https://shop.example/sale' },
      }),
    )
  })

  it('swaps href for ref when the other kind is chosen, never keeping both', async () => {
    const user = userEvent.setup()
    const group = await openLink({
      title: 'Spring sale',
      cta: { label: 'Shop now', href: 'https://shop.example/sale' },
    })

    await user.click(within(group).getByRole('radio', { name: 'A document in this project' }))
    const picker = within(group).getByRole('combobox', { name: 'Document' })
    await user.click(picker)
    await user.click(await screen.findByRole('option', { name: /landing\/hero/ }))
    await save(user)

    await waitFor(() => expect(stored().cta).toEqual({ label: 'Shop now', ref: 'landing/hero' }))
  })

  it('reads a stored ref back as a document link', async () => {
    const group = await openLink({ title: 'Spring sale', cta: { ref: 'landing/hero' } })

    expect(within(group).getByRole('radio', { name: 'A document in this project' })).toBeChecked()
    // The document's own title once the environment's documents have arrived
    // — the key until then, which the tree beside the form no longer leaves
    // time to see: it reads the same listing, and has usually asked first.
    const picker = within(group).getByRole('combobox', { name: 'Document' })
    await waitFor(() => expect(picker).toHaveValue('Hero'))
    expect(within(group).queryByLabelText('Address')).toBeNull()
  })

  it('says which schemes an address may use, before the server does', async () => {
    const user = userEvent.setup()
    const group = await openLink()

    await user.type(within(group).getByLabelText('Address'), 'javascript:alert(1)')

    expect(
      within(group).getByText('Use an http, https, mailto or tel address.'),
    ).toBeInTheDocument()
  })

  it('takes the property off the body when the link is emptied', async () => {
    const user = userEvent.setup()
    const group = await openLink({
      title: 'Spring sale',
      cta: { href: 'https://shop.example/sale' },
    })

    await user.clear(within(group).getByLabelText('Address'))
    await save(user)

    await waitFor(() => expect(stored()).not.toHaveProperty('cta'))
  })

  it('places the API’s link refusal under the field', async () => {
    const user = userEvent.setup()
    const group = await openLink({ title: 'Spring sale', cta: { label: 'Shop now' } })
    server.use(
      http.put(
        '/api/v1/projects/:project/envs/:env/documents/*',
        () =>
          HttpResponse.json(
            {
              error: 'validation_failed',
              message: 'Could not save the document.',
              fields: { 'content.cta': 'A link needs either `href` or `ref`.' },
            },
            { status: 422 },
          ),
        { once: true },
      ),
    )

    await user.type(within(group).getByLabelText('Label'), '!')
    await save(user)

    expect(await screen.findByText('A link needs either `href` or `ref`.')).toBeInTheDocument()
  })
})
