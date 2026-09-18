import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderWithRouter } from '../render'
import { PublishControls } from '@/components/versions/publish-controls'

describe('PublishControls', () => {
  it('shows Draft for a never-published document', async () => {
    await renderWithRouter(
      <PublishControls
        slug="acme"
        env="main"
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

  it('flags unpublished changes with text, not only colour', async () => {
    await renderWithRouter(
      <PublishControls
        slug="acme"
        env="main"
        document={fx.documentView({ version: 4, publishedVersion: 2 })}
        dirty={false}
        onPublish={vi.fn()}
        onUnpublish={vi.fn()}
      />,
    )
    expect(screen.getByText(/Published v2/)).toBeInTheDocument()
    expect(screen.getByText('Unpublished changes')).toBeInTheDocument()
  })

  // `aria-disabled` rather than `disabled`, the trade Save makes: a keyboard
  // user can still land on Publish and hear why it does nothing, and focus has
  // somewhere to go after an unpublish takes the menu away — a `disabled`
  // button cannot take focus at all, and `focus()` on it lands on `<body>`.
  it('refuses Publish while there are unsaved edits, without taking it out of reach', async () => {
    const onPublish = vi.fn()
    await renderWithRouter(
      <PublishControls
        slug="acme"
        env="main"
        document={fx.documentView()}
        dirty
        onPublish={onPublish}
        onUnpublish={vi.fn()}
      />,
    )
    const b = screen.getByRole('button', { name: 'Publish' })
    expect(b).toHaveAttribute('aria-disabled', 'true')
    expect(b).not.toHaveAttribute('disabled')
    expect(b).toHaveAccessibleDescription('Save first')

    b.focus()
    expect(b).toHaveFocus()
    await userEvent.click(b)
    await userEvent.keyboard('{Enter}')
    expect(onPublish).not.toHaveBeenCalled()
  })
})
