import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { fx, hash } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

function documentHolds(key: string, locale: string, content: unknown) {
  const id = documentId(key, locale)
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

const path = `/p/${fx.project.slug}/content`
const table = () => screen.getByRole('table', { name: 'Unfinished work' })
const rowFor = (pattern: RegExp) => within(table()).getByRole('row', { name: pattern })

describe('the work-queue table', () => {
  it('names one locale per row and links to that locale', async () => {
    await renderRoute(`${path}?view=missing`)
    await screen.findByRole('table', { name: 'Unfinished work' })

    const row = rowFor(/docs\/intro.*de-DE/)
    // The row *is* the missing locale, so the link opens the screen that
    // offers to start it rather than the one that already exists.
    const link = within(row).getByRole('link', { name: 'docs/intro' })
    expect(link).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
    expect(within(row).getByText('Missing')).toBeInTheDocument()
  })

  it('says how much a partial translation still inherits', async () => {
    // `body` in the source and not in the translation: one inherited field,
    // and `sku` is shared across locales so it is never one.
    documentHolds('landing/spring', 'en-US', { title: 'Spring sale', sku: 'A1', body: 'Hello' })
    documentHolds('landing/spring', 'de-DE', { title: 'Frühlingsangebot' })
    await renderRoute(`${path}?view=partial`)
    await screen.findByRole('table', { name: 'Unfinished work' })

    const row = rowFor(/landing\/spring.*de-DE/)
    expect(within(row).getByText('Partial')).toBeInTheDocument()
    expect(row).toHaveTextContent('1 field inherited')
  })

  it('shows publication as its own fact, with the live version', async () => {
    await renderRoute(`${path}?view=unpublished`)
    await screen.findByRole('table', { name: 'Unfinished work' })

    const intro = rowFor(/docs\/intro.*en-US/)
    expect(intro).toHaveTextContent('v2')
    expect(intro).toHaveTextContent('Live v1')

    // Never published at all is a different sentence from "moved on since".
    const hero = rowFor(/landing\/hero.*en-US/)
    expect(hero).toHaveTextContent('Draft')
    expect(hero).not.toHaveTextContent('Live v')
  })

  it('gives every row a link a keyboard can reach', async () => {
    await renderRoute(`${path}?view=unpublished`)
    await screen.findByRole('table', { name: 'Unfinished work' })

    for (const row of within(table()).getAllByRole('row').slice(1)) {
      expect(within(row).getByRole('link')).toBeInTheDocument()
    }
  })
})
