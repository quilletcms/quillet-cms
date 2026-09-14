import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { deletionBlockedBy } from '@/lib/components'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const DELETE = '/api/v1/projects/:project/envs/:env/documents/*'
const path = `/p/${fx.project.slug}/components`

/** A summary as the listing answers one, with only what a test cares about. */
function summary(overrides: Partial<Parameters<typeof deletionBlockedBy>[0]> = {}) {
  return {
    name: 'hero',
    title: null,
    fields: 1,
    embeds: [] as string[],
    singleton: false,
    page: false,
    version: 1,
    publishedVersion: null,
    documents: 0,
    ...overrides,
  }
}

/** The library, with one component's actions open. */
async function openActions(label: string) {
  const user = userEvent.setup()
  const rendered = await renderRoute(path)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: new RegExp(`^${label}`) })
  await user.click(within(row).getByRole('button', { name: `Actions for ${label}` }))
  return { user, ...rendered }
}

/** A component nothing is bound to and nothing points at. */
function anUnusedComponent() {
  state.documents.set(
    '_schemas/faq@en-US',
    fx.documentView({
      key: '_schemas/faq',
      title: null,
      content: { type: 'object', title: 'FAQ', properties: {}, additionalProperties: false },
    }),
  )
}

describe('why a component cannot be deleted', () => {
  it('counts the instances first, because that is what the listing already knows', () => {
    expect(deletionBlockedBy(summary({ documents: 1 }), [], {})).toBe('Used by 1 instance')
    expect(deletionBlockedBy(summary({ documents: 12 }), [], {})).toBe('Used by 12 instances')
  })

  it('names the component that embeds it, by what the library calls that one', () => {
    const items = [summary(), summary({ name: 'page', title: 'Page', embeds: ['hero'] })]
    expect(deletionBlockedBy(summary(), items, {})).toBe('Embedded by Page')
  })

  it('names a component that points at it, out of whatever bodies are loaded', () => {
    const items = [summary(), summary({ name: 'page', title: 'Page' })]
    const bodies = {
      page: {
        type: 'object',
        properties: { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
      },
    }
    expect(deletionBlockedBy(summary(), items, bodies)).toBe('Referenced by Page')
  })

  it('is nothing at all when no route is in use', () => {
    expect(deletionBlockedBy(summary(), [summary({ name: 'page', title: 'Page' })], {})).toBeNull()
  })

  it('never counts the component against itself', () => {
    const items = [summary({ name: 'page', title: 'Page', embeds: ['page'] })]
    expect(deletionBlockedBy(items[0], items, { page: { $ref: 'page' } })).toBeNull()
  })
})

describe('deleting a component', () => {
  it.each([
    ['hero', 'Used by 2 instances'],
    ['cta', 'Embedded by Page'],
  ])('says why %s cannot be deleted, before the attempt', async (label, reason) => {
    await openActions(label)

    const item = screen.getByRole('menuitem', { name: 'Delete' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    // Visible inside the open menu as well as on the item, so it reaches a
    // keyboard user rather than only a pointer hovering a native title.
    expect(screen.getByText(reason)).toBeInTheDocument()
  })

  it('deletes an unused component after naming it in the confirmation', async () => {
    anUnusedComponent()
    const { user } = await openActions('FAQ')

    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this component?' })
    expect(within(dialog).getByText(/_schemas\/faq/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete component' }))

    await waitFor(() => expect(state.documents.has('_schemas/faq@en-US')).toBe(false))
  })

  it('shows the API’s refusal with its referrers when a count was stale', async () => {
    anUnusedComponent()
    server.use(
      http.delete(DELETE, () =>
        HttpResponse.json(
          {
            error: 'in_use',
            message: 'This component is in use.',
            usedBy: [{ key: 'landing/spring', locale: 'en-US' }],
          },
          { status: 409 },
        ),
      ),
    )
    const { user } = await openActions('FAQ')

    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this component?' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete component' }))

    expect(
      await within(dialog).findByText('This component is in use. landing/spring (en-US).'),
    ).toBeInTheDocument()
    expect(state.documents.has('_schemas/faq@en-US')).toBe(true)
  })
})
