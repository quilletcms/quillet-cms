import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MetadataChoice } from '@/components/editor/metadata-choice'
import type { MetadataSides } from '@/components/editor/metadata-choice'

const YOURS = {
  title: 'Mine title',
  order: 3,
  tags: ['one', 'two'],
  searchable: true,
  schema: 'hero' as string | null | undefined,
}

const LATEST = {
  title: 'Their title',
  order: 3,
  tags: [],
  searchable: null as boolean | null,
  schema: 'hero' as string | null | undefined,
}

const ALL_YOURS: MetadataSides = {
  title: 'yours',
  order: 'yours',
  tags: 'yours',
  searchable: 'yours',
  schema: 'yours',
}

describe('<MetadataChoice>', () => {
  it('asks only about the fields the two sides disagree on', () => {
    render(<MetadataChoice yours={YOURS} latest={LATEST} choice={ALL_YOURS} onChange={vi.fn()} />)

    expect(screen.getByRole('group', { name: 'Title' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Tags' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Searchable' })).toBeInTheDocument()
    // The same on both sides, so there is nothing to decide.
    expect(screen.queryByRole('group', { name: 'Order' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Schema' })).toBeNull()
  })

  it('shows a list as a list and an absent value as a dash', () => {
    render(<MetadataChoice yours={YOURS} latest={LATEST} choice={ALL_YOURS} onChange={vi.fn()} />)

    expect(screen.getByRole('group', { name: 'Tags' })).toHaveTextContent('one, two')
    // Two different kinds of nothing, and neither is a blank space on screen.
    expect(screen.getByRole('group', { name: 'Tags' })).toHaveTextContent('—')
    expect(screen.getByRole('group', { name: 'Searchable' })).toHaveTextContent('On')
    expect(screen.getByRole('group', { name: 'Searchable' })).toHaveTextContent('—')
  })

  it('starts on yours and reports the other side when it is picked', async () => {
    const onChange = vi.fn()
    render(<MetadataChoice yours={YOURS} latest={LATEST} choice={ALL_YOURS} onChange={onChange} />)

    const row = screen.getByRole('group', { name: 'Title' })
    expect(within(row).getByRole('radio', { name: 'Yours' })).toBeChecked()
    expect(within(row).getByRole('radio', { name: 'Latest' })).not.toBeChecked()

    await userEvent.click(within(row).getByRole('radio', { name: 'Latest' }))
    expect(onChange).toHaveBeenCalledWith('title', 'latest')
  })

  it('renders nothing at all when the two sides agree about everything', () => {
    const { container } = render(
      <MetadataChoice yours={YOURS} latest={YOURS} choice={ALL_YOURS} onChange={vi.fn()} />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})
