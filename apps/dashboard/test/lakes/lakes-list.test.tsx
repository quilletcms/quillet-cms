import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const DOCUMENTS = '/api/v1/projects/:project/envs/:env/documents'
const BROKE = 'The document store is unreachable.'

const table = () => screen.findByRole('table', { name: 'Data lakes' })

/**
 * The columns of design §8.1, in order. A cell is found by its column because
 * the first cell also carries the row's values on one stacked line for a phone,
 * and jsdom draws both: a row-wide `getByText` would find two.
 */
const COLUMNS = ['Name', 'Title', 'Status', 'Updated'] as const
const cell = (row: HTMLElement, column: (typeof COLUMNS)[number]) =>
  within(row).getAllByRole('cell')[COLUMNS.indexOf(column)]

const rowOf = (lakes: HTMLElement, name: string) =>
  within(lakes).getByRole('row', { name: new RegExp(`^${name}`) })

describe('the Data lakes list', () => {
  it('lists every lake with its title, status and when it changed', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/lakes')
    const lakes = await table()

    expect(
      within(lakes)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([...COLUMNS])

    const checkout = rowOf(lakes, 'checkout-errors')
    expect(
      within(cell(checkout, 'Name')).getByRole('link', { name: 'checkout-errors' }),
    ).toHaveAttribute('href', '/p/acme/lakes/checkout-errors')
    expect(cell(checkout, 'Title')).toHaveTextContent('Checkout errors')
    expect(cell(checkout, 'Status')).toHaveTextContent('Unpublished changes')
    // When, never how many: the list has no field count (design §16).
    expect(cell(checkout, 'Updated').textContent).not.toBe('')
    const updatedAt = state.documents.get(documentId('_lakes/checkout-errors', 'en-US'))!.updatedAt
    const time = cell(checkout, 'Updated').querySelector('time')
    expect(time).not.toBeNull()
    expect((time as HTMLTimeElement).dateTime).toBe(updatedAt)

    const buttons = rowOf(lakes, 'common-buttons')
    expect(cell(buttons, 'Title')).toHaveTextContent('Shared buttons')
    expect(cell(buttons, 'Status')).toHaveTextContent('Published')

    const onboarding = rowOf(lakes, 'onboarding')
    expect(cell(onboarding, 'Title')).toHaveTextContent('—')
    expect(cell(onboarding, 'Status')).toHaveTextContent('Draft')

    // Offered over the table, where the page header has it.
    expect(screen.getByRole('button', { name: 'New data lake' })).toBeInTheDocument()
  })

  it('says what a lake is for when there are none', async () => {
    await renderRoute('/p/acme/lakes')

    expect(await screen.findByText(copy.lakes.emptyTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.lakes.emptyDescription)).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Data lakes' })).toBeNull()
    // Once: the empty state offers it, and the header has nothing to stand over.
    expect(
      within(screen.getByRole('main')).getAllByRole('button', { name: 'New data lake' }),
    ).toHaveLength(1)
  })

  it('shows the listing’s failure with a Try again', async () => {
    server.use(
      http.get(DOCUMENTS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/lakes')

    expect(await screen.findByRole('alert')).toHaveTextContent(BROKE)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('keeps ?env= on every row link', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/lakes?env=staging')
    const lakes = await table()

    const hrefs = within(lakes)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
    expect(hrefs).toHaveLength(3)
    for (const href of hrefs) expect(href).toMatch(/\?env=staging$/)
  })
})
