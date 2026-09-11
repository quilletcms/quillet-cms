import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SchemaErrors } from '@/components/editor/schema-errors'

const MISSING = { path: 'content.title', message: 'Missing `title`.' }
const DEEP = { path: 'content.faq.2.answer', message: 'Must be a string.' }

describe('the problem list under the editor', () => {
  it('is not on the page at all while there is nothing wrong', () => {
    const { container } = render(<SchemaErrors problems={[]} onSelect={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('counts one problem in the singular', async () => {
    render(<SchemaErrors problems={[MISSING]} onSelect={() => {}} />)
    expect(await screen.findByRole('region', { name: '1 problem' })).toBeInTheDocument()
  })

  it('counts several in the plural, and names the path each is about', async () => {
    render(<SchemaErrors problems={[MISSING, DEEP]} onSelect={() => {}} />)

    const list = await screen.findByRole('region', { name: '2 problems' })
    const rows = within(list).getAllByRole('button')
    expect(rows).toHaveLength(2)
    // Without the `content.` the API keys its answers by: the person is looking
    // at the body, and every path in this list starts with it.
    expect(rows[0]).toHaveTextContent('title')
    expect(rows[0]).toHaveTextContent('Missing `title`.')
    expect(rows[0]).not.toHaveTextContent('content.title')
    expect(rows[1]).toHaveTextContent('faq.2.answer')
  })

  it('announces the count politely, and leaves the rows out of the region', async () => {
    render(<SchemaErrors problems={[MISSING, DEEP]} onSelect={() => {}} />)

    const live = await screen.findByRole('status')
    expect(live).toHaveTextContent('2 problems')
    expect(live).not.toHaveTextContent('faq.2.answer')
  })

  it('hands the problem back when its row is clicked, so the editor can go there', async () => {
    const onSelect = vi.fn()
    render(<SchemaErrors problems={[MISSING, DEEP]} onSelect={onSelect} />)

    await userEvent.click(await screen.findByRole('button', { name: /faq\.2\.answer/ }))
    expect(onSelect).toHaveBeenCalledWith(DEEP)
  })
})
