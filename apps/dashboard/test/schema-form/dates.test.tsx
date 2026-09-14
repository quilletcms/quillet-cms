import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { compileSchema, validate } from '@/lib/schema-validate'

const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

/** A `page` whose one extra property is the field under test. */
function pageHas(name: string, property: unknown) {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: { title: { type: 'string' }, [name]: property },
      additionalProperties: false,
      'x-quillet': { order: ['title', name] },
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

describe('a date and a moment on the form', () => {
  it('draws a date as a date box and round-trips YYYY-MM-DD', async () => {
    const user = userEvent.setup()
    pageHas('publishOn', { type: 'string', format: 'date' })
    documentHolds({ title: 'Spring sale' })
    await renderRoute(SPRING)

    const box = await screen.findByLabelText('publishOn')
    expect(box).toHaveAttribute('type', 'date')
    await user.type(box, '2026-09-12')
    await save(user)

    await waitFor(() => expect(stored()).toMatchObject({ publishOn: '2026-09-12' }))
  })

  it('writes an RFC 3339 moment for a date and time', async () => {
    const user = userEvent.setup()
    pageHas('publishAt', { type: 'string', format: 'date-time' })
    documentHolds({ title: 'Spring sale' })
    await renderRoute(SPRING)

    const box = await screen.findByLabelText('publishAt')
    expect(box).toHaveAttribute('type', 'datetime-local')
    await user.type(box, '2026-09-12T09:30')
    await save(user)

    await waitFor(() => expect(stored()).toMatchObject({ publishAt: '2026-09-12T09:30:00Z' }))
  })

  it('shows a stored moment in the box without shifting it', async () => {
    pageHas('publishAt', { type: 'string', format: 'date-time' })
    documentHolds({ title: 'Spring sale', publishAt: '2026-09-12T09:30:00Z' })
    await renderRoute(SPRING)

    expect(await screen.findByLabelText('publishAt')).toHaveValue('2026-09-12T09:30')
  })

  it('leaves a moment it cannot hold in a text box rather than rewriting it', async () => {
    pageHas('publishAt', { type: 'string', format: 'date-time' })
    documentHolds({ title: 'Spring sale', publishAt: '2026-09-12T09:30:00+02:00' })
    await renderRoute(SPRING)

    const box = await screen.findByLabelText('publishAt')
    expect(box).toHaveAttribute('type', 'text')
    expect(box).toHaveValue('2026-09-12T09:30:00+02:00')
    expect(
      screen.getByText('This moment has an offset a date box cannot hold; edit it as text.'),
    ).toBeInTheDocument()
  })

  it('says so where somebody reading the field would hear it', async () => {
    pageHas('publishAt', { type: 'string', format: 'date-time' })
    documentHolds({ title: 'Spring sale', publishAt: '2026-09-12T09:30:00+02:00' })
    await renderRoute(SPRING)

    const box = await screen.findByLabelText('publishAt')
    const described = (box.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
    expect(described).toContain('This moment has an offset a date box cannot hold')
  })

  it('takes the property off the body when a date is cleared', async () => {
    const user = userEvent.setup()
    pageHas('publishOn', { type: 'string', format: 'date' })
    documentHolds({ title: 'Spring sale', publishOn: '2026-09-12' })
    await renderRoute(SPRING)

    await user.clear(await screen.findByLabelText('publishOn'))
    await save(user)

    await waitFor(() => expect(stored()).not.toHaveProperty('publishOn'))
  })

  it('draws url and email as their own input types', async () => {
    const id = documentId('_schemas/page', 'en-US')
    state.documents.set(id, {
      ...state.documents.get(id)!,
      content: {
        type: 'object',
        title: 'Page',
        properties: {
          title: { type: 'string' },
          site: { type: 'string', format: 'uri' },
          contact: { type: 'string', format: 'email' },
        },
        additionalProperties: false,
        'x-quillet': { order: ['title', 'site', 'contact'] },
      },
    })
    documentHolds({ title: 'Spring sale' })
    await renderRoute(SPRING)

    expect(await screen.findByLabelText('site')).toHaveAttribute('type', 'url')
    expect(screen.getByLabelText('contact')).toHaveAttribute('type', 'email')
  })

  it('records which of the four formats the browser’s validator asserts', () => {
    // `@cfworker/json-schema` *asserts* `format`, which ajv does not by
    // default — so a client-side problem can appear for a value the API
    // accepts. Pinned as a test rather than left as a surprise: if the
    // library's behaviour changes, this is the line that says so.
    expect(
      validate(compileSchema({ type: 'string', format: 'date' }, {}), 'not-a-date'),
    ).toHaveLength(1)
    expect(
      validate(compileSchema({ type: 'string', format: 'date' }, {}), '2026-09-12'),
    ).toHaveLength(0)
    for (const [format, bad] of [
      ['date-time', 'not-a-moment'],
      ['uri', 'not a uri'],
      ['email', 'not-an-email'],
    ] as const) {
      expect(validate(compileSchema({ type: 'string', format }, {}), bad)).toHaveLength(1)
    }
  })
})
