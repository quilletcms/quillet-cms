import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ApiError } from '@/api/errors'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

describe('LoadingState', () => {
  it('announces what is loading without showing the words', () => {
    render(<LoadingState label="Loading projects" />)
    expect(screen.getByRole('status', { name: 'Loading projects' })).toBeInTheDocument()
  })
})

describe('EmptyState', () => {
  it('renders the title, the description and the action', () => {
    render(
      <EmptyState
        title="No projects yet"
        description="A project is one site, one content model, one set of keys."
        action={<Button>New project</Button>}
      />,
    )
    expect(screen.getByRole('heading', { name: 'No projects yet' })).toBeInTheDocument()
    expect(
      screen.getByText('A project is one site, one content model, one set of keys.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New project' })).toBeInTheDocument()
  })
})

describe('ErrorState', () => {
  it("shows the API's own message and retries on request", async () => {
    const onRetry = vi.fn()
    render(
      <ErrorState
        error={new ApiError(403, 'forbidden', 'You do not have access to this project.', {})}
        onRetry={onRetry}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('You do not have access to this project.')
    await userEvent.click(screen.getByRole('button', { name: copy.tryAgain }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  // A `TypeError` from a dropped connection has a message written for a
  // developer. Showing it to a person is worse than saying nothing useful.
  it('falls back to the generic copy for a failure that is not ours', () => {
    render(<ErrorState error={new TypeError('Failed to fetch')} onRetry={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent(copy.somethingWentWrong)
    expect(screen.queryByText(/Failed to fetch/)).toBeNull()
  })
})

describe('Banner', () => {
  it('interrupts for an error and waits its turn otherwise', () => {
    const { rerender } = render(<Banner tone="error">Could not publish.</Banner>)
    expect(screen.getByText('Could not publish.').closest('[data-slot=alert]')).toHaveAttribute(
      'role',
      'alert',
    )
    rerender(<Banner tone="success">Published.</Banner>)
    expect(screen.getByText('Published.').closest('[data-slot=alert]')).toHaveAttribute(
      'role',
      'status',
    )
  })
})
