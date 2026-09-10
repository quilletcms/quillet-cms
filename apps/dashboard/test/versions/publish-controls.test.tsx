import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { fx } from '../msw/fixtures'
import { PublishControls } from '@/components/versions/publish-controls'

describe('PublishControls', () => {
  it('shows Draft for a never-published document', () => {
    render(
      <PublishControls
        document={fx.documentView({ version: 1, publishedVersion: null })}
        dirty={false}
        onPublish={vi.fn()}
        onUnpublish={vi.fn()}
      />,
    )
    expect(screen.getByText('Draft')).toBeInTheDocument()
    // Nothing is live, so there is nothing to take down — not a disabled
    // Unpublish, which would be an offer to undo something that never happened.
    expect(screen.queryByRole('button', { name: 'Unpublish' })).toBeNull()
  })

  it('flags unpublished changes with text, not only colour', () => {
    render(
      <PublishControls
        document={fx.documentView({ version: 4, publishedVersion: 2 })}
        dirty={false}
        onPublish={vi.fn()}
        onUnpublish={vi.fn()}
      />,
    )
    expect(screen.getByText(/Published v2/)).toBeInTheDocument()
    expect(screen.getByText('Unpublished changes')).toBeInTheDocument()
  })

  it('disables Publish while there are unsaved edits', () => {
    render(
      <PublishControls
        document={fx.documentView()}
        dirty
        onPublish={vi.fn()}
        onUnpublish={vi.fn()}
      />,
    )
    const b = screen.getByRole('button', { name: 'Publish' })
    expect(b).toBeDisabled()
    expect(b).toHaveAccessibleDescription('Save first')
  })
})
