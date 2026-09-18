import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { LineDiff } from '@/components/editor/line-diff'

describe('<LineDiff>', () => {
  it('says added and removed in words, with the marker as decoration', () => {
    render(<LineDiff before={'a\nb'} after={'a\nc'} label="Their changes" />)

    const list = screen.getByRole('list', { name: 'Their changes' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([' a', '−Removed: b', '+Added: c'])

    // The marker repeats the word, so it is hidden from anyone being read to —
    // and the word is there for anyone who cannot tell the two colours apart.
    for (const item of items) {
      expect(item.querySelector('[aria-hidden="true"]')).not.toBeNull()
    }
    expect(within(items[1]).getByText('Removed:')).toHaveClass('sr-only')
    expect(within(items[2]).getByText('Added:')).toHaveClass('sr-only')
  })

  it('keeps a little context around a change and counts the rest', () => {
    const same = Array.from({ length: 10 }, (_, i) => `l${i}`).join('\n')
    render(<LineDiff before={`${same}\nx`} after={`${same}\ny`} label="Your changes" />)

    const list = screen.getByRole('list', { name: 'Your changes' })
    expect(within(list).getByText('… 8 unchanged lines …')).toBeInTheDocument()
    expect(within(list).queryByText('l0')).toBeNull()
    expect(within(list).getByText('l9')).toBeInTheDocument()
    expect(list).toHaveTextContent('Removed: x')
    expect(list).toHaveTextContent('Added: y')
  })

  it('says so when the two texts are the same', () => {
    render(<LineDiff before={'a\nb'} after={'a\nb'} label="Their changes" />)

    const list = screen.getByRole('list', { name: 'Their changes' })
    expect(within(list).getByText('No changes.')).toBeInTheDocument()
    expect(list).not.toHaveTextContent('Added:')
    expect(list).not.toHaveTextContent('Removed:')
  })
})
