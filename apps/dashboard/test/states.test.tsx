import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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

  // The live region is the sentence and nothing else: an alert that held its
  // own buttons would read them out every time the state mounted.
  it('keeps the alert region to the message alone', () => {
    render(
      <ErrorState
        error={new ApiError(500, 'internal', 'No.', {})}
        onRetry={vi.fn()}
        action={<a href="/">Home</a>}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('No.')
    expect(within(alert).queryByRole('button')).toBeNull()
    expect(within(alert).queryByRole('link')).toBeNull()
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
  })

  // Retrying a project that does not exist changes nothing, so a screen whose
  // only offer is that button is a dead end.
  it('can offer somewhere else to go beside trying again', () => {
    render(
      <ErrorState
        error={new ApiError(404, 'not_found', 'This project does not exist.', {})}
        onRetry={vi.fn()}
        action={<a href="/">All projects</a>}
      />,
    )
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All projects' })).toHaveAttribute('href', '/')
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

  // A banner that offers something to do keeps the doing inside the box —
  // the message and its action are one thing (spec §9.2) — and outside the
  // live region, for the same reason `ErrorState` does: a region is read out
  // whole each time it appears, and "Retry, button" is not the news.
  it('keeps its action in the box and out of the live region', () => {
    render(
      <Banner tone="error" title="Could not load the schema" action={<Button>Retry</Button>}>
        Validation is off until it loads.
      </Banner>,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Could not load the schema')
    expect(alert).toHaveTextContent('Validation is off until it loads.')
    expect(alert).not.toHaveTextContent('Retry')
    expect(within(alert).queryByRole('button')).toBeNull()
    const box = alert.closest('[data-slot=alert]')
    expect(box).not.toBeNull()
    expect(within(box as HTMLElement).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  // Whatever the caller hangs on the banner — a class, a ref, a tabIndex —
  // lands on the box, with or without an action in it.
  it('puts its own props on the box whether or not it has an action', () => {
    const { rerender } = render(
      <Banner tone="info" className="mt-4" data-testid="banner">
        Plain.
      </Banner>,
    )
    expect(screen.getByTestId('banner')).toHaveAttribute('data-slot', 'alert')
    expect(screen.getByTestId('banner')).toHaveClass('mt-4')
    rerender(
      <Banner tone="info" className="mt-4" data-testid="banner" action={<Button>Undo</Button>}>
        With an action.
      </Banner>,
    )
    expect(screen.getByTestId('banner')).toHaveAttribute('data-slot', 'alert')
    expect(screen.getByTestId('banner')).toHaveClass('mt-4')
    expect(
      within(screen.getByTestId('banner')).getByRole('button', { name: 'Undo' }),
    ).toBeInTheDocument()
  })

  // Spec §9.4: colour is never the only thing that says which kind of message
  // this is. Each tone draws a different glyph, and the glyph is hidden from
  // the screen reader because the sentence beside it already says the same.
  it('marks every tone with an icon as well as a colour', () => {
    const iconOf = (text: string) => {
      const alert = screen.getByText(text).closest('[data-slot=alert]')
      return alert?.querySelector(':scope > svg')
    }

    const { rerender } = render(<Banner tone="error">Could not publish.</Banner>)
    expect(iconOf('Could not publish.')).toHaveAttribute('aria-hidden', 'true')
    const error = iconOf('Could not publish.')?.getAttribute('class')

    rerender(<Banner tone="info">Nothing to publish.</Banner>)
    const info = iconOf('Nothing to publish.')?.getAttribute('class')

    rerender(<Banner tone="success">Published.</Banner>)
    const success = iconOf('Published.')?.getAttribute('class')

    // lucide names its icons in the class list, so three different names is the
    // machine-checkable form of "these are three different glyphs".
    expect(new Set([error, info, success]).size).toBe(3)
  })
})
