import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PageHeader } from '@/components/page-header'

describe('PageHeader', () => {
  it('names the page with its one heading, and says what it is for', () => {
    render(
      <PageHeader
        title="Media"
        description="Files shared by every environment."
        actions={<button type="button">Upload files</button>}
      />,
    )
    const heading = screen.getByRole('heading', { level: 1, name: 'Media' })
    expect(heading).toHaveClass('text-2xl', 'font-semibold', 'tracking-tight')
    expect(screen.getByText('Files shared by every environment.')).toHaveClass(
      'text-muted-foreground',
    )
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument()
  })

  it('makes the heading focusable by script only when the page asks for it', () => {
    const { unmount } = render(<PageHeader title="Promote" />)
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveAttribute('tabindex')
    unmount()
    render(<PageHeader title="Content" focusable />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveAttribute('tabindex', '-1')
  })

  it('draws nothing for a description or actions it was not given', () => {
    const { container } = render(<PageHeader title="Promote" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Promote' })).toBeInTheDocument()
    expect(container.querySelectorAll('p')).toHaveLength(0)
    expect(container.firstElementChild?.children).toHaveLength(1)
  })

  // The mockups keep the actions on the right however long the explanation
  // runs (spec §3.5): from 640 px the row never wraps, the text gives way and
  // the actions do not; on a phone the row may wrap them under the title.
  it('keeps the actions beside a long explanation from 640 px, and wraps them only on a phone', () => {
    render(
      <PageHeader
        title="Keys"
        description={'A long explanation. '.repeat(12)}
        actions={<button type="button">New key</button>}
      />,
    )
    const heading = screen.getByRole('heading', { level: 1, name: 'Keys' })
    const text = heading.parentElement!
    const row = text.parentElement!
    const actions = screen.getByRole('button', { name: 'New key' }).parentElement!
    expect(row).toHaveClass('flex', 'flex-wrap', 'sm:flex-nowrap')
    expect(text).toHaveClass('min-w-0')
    expect(text).not.toHaveClass('shrink-0')
    expect(actions).toHaveClass('shrink-0')
    expect(actions.parentElement).toBe(row)
  })
})
