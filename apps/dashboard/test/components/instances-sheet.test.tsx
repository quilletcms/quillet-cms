import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const VALIDATE = '/api/v1/projects/:project/envs/:env/schemas/:name/validate'
const BROKE = 'The schema store is unreachable.'
const path = `/p/${fx.project.slug}/components`

/** The page, with the sheet open on `page`'s two instances. */
async function openSheet() {
  const user = userEvent.setup()
  await renderRoute(path)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: /^Page/ })
  await user.click(within(row).getByRole('button', { name: '2 instances' }))
  return { user, sheet: await screen.findByRole('dialog', { name: 'Instances of Page' }) }
}

/** A report of `count` valid instances, which is what the cap is measured in. */
function manyResults(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    key: `landing/page-${index}`,
    locale: 'en-US',
    valid: true,
    fields: {},
    preview: `Page ${index}`,
  }))
}

describe('the instances sheet', () => {
  it('lists every instance by its preview, with what is wrong with it', async () => {
    const { sheet } = await openSheet()

    const row = await within(sheet).findByRole('link', { name: 'Spring sale' })
    expect(row).toHaveAttribute('href', expect.stringContaining('/docs/landing/spring'))
    // The key stays on the row whatever the label is: it is the address, and a
    // list of previews with no addresses is a list nobody can act on.
    expect(within(sheet).getAllByText('landing/spring')).toHaveLength(2)
    expect(within(sheet).getByText('en-US')).toBeInTheDocument()
    expect(within(sheet).getByText('de-DE')).toBeInTheDocument()
    // The German translation is bound by the key, and it matches too.
    expect(within(sheet).getByRole('link', { name: 'Frühlingsangebot' })).toBeInTheDocument()
    expect(within(sheet).getAllByText('Valid')).toHaveLength(2)
  })

  it('counts the problems of an instance that has them', async () => {
    // `title` is required by `fx.pageSchema`, and this body has nothing in it.
    state.documents.get('landing/spring@en-US')!.content = {}
    const { sheet } = await openSheet()

    expect(await within(sheet).findByText('1 problem')).toBeInTheDocument()
  })

  it('falls back to the key when the component names no preview for the row', async () => {
    state.documents.get('landing/spring@en-US')!.preview = null
    const { sheet } = await openSheet()

    expect(await within(sheet).findByRole('link', { name: 'landing/spring' })).toBeInTheDocument()
  })

  it('says what an instance is when there are none yet', async () => {
    server.use(http.post(VALIDATE, () => HttpResponse.json({ results: [] })))
    const { sheet } = await openSheet()

    expect(await within(sheet).findByText('No instances yet')).toBeInTheDocument()
  })

  it('says so at the route’s cap, and not below it', async () => {
    server.use(http.post(VALIDATE, () => HttpResponse.json({ results: manyResults(499) })))
    const { sheet } = await openSheet()

    await within(sheet).findByRole('link', { name: 'Page 0' })
    expect(within(sheet).queryByText('The first 500 instances are listed.')).toBeNull()
  })

  it('says so at the route’s cap', async () => {
    server.use(http.post(VALIDATE, () => HttpResponse.json({ results: manyResults(500) })))
    const { sheet } = await openSheet()

    expect(
      await within(sheet).findByText('The first 500 instances are listed.'),
    ).toBeInTheDocument()
  })

  it('keeps the mode toggle, and re-asks when it changes', async () => {
    const modes: (string | null)[] = []
    server.use(
      http.post(VALIDATE, ({ request }) => {
        modes.push(new URL(request.url).searchParams.get('mode'))
        return HttpResponse.json({ results: [] })
      }),
    )
    const { user, sheet } = await openSheet()
    await within(sheet).findByText('No instances yet')
    expect(modes).toEqual(['current'])

    await user.click(within(sheet).getByRole('radio', { name: 'Published' }))

    expect(await within(sheet).findByText('No instances yet')).toBeInTheDocument()
    expect(modes).toEqual(['current', 'published'])
  })

  it('offers a retry when the report fails', async () => {
    server.use(
      http.post(VALIDATE, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    const { sheet } = await openSheet()

    const alert = await within(sheet).findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    expect(within(sheet).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
