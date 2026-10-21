import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ContentStatus } from '@/components/content/content-status'
import { contentStatus } from '@/components/content/content-status-state'

describe('contentStatus', () => {
  it('is live when the published version is the current one', () => {
    expect(contentStatus({ version: 3, publishedVersion: 3 })).toBe('live')
  })

  it('is changed when the published version is behind the current one', () => {
    expect(contentStatus({ version: 3, publishedVersion: 2 })).toBe('changed')
  })

  it('is a draft when nothing has been published', () => {
    expect(contentStatus({ version: 1, publishedVersion: null })).toBe('draft')
    expect(contentStatus({ version: null, publishedVersion: null })).toBe('draft')
  })

  // Neither should come from the API; each still gets one of the three words.
  it('is changed when something is live and there is no current version', () => {
    expect(contentStatus({ version: null, publishedVersion: 3 })).toBe('changed')
  })

  it('is live when the published version is somehow ahead', () => {
    expect(contentStatus({ version: 2, publishedVersion: 3 })).toBe('live')
  })
})

describe('ContentStatus', () => {
  // The word carries the meaning; the dot is a second cue nobody hears
  // (spec §4), so it is hidden from the accessibility tree.
  it.each([
    ['live', 'Published', 'bg-status-live'],
    ['changed', 'Changed', 'bg-status-changed'],
  ] as const)('says %s as "%s" beside a filled dot', (status, word, dot) => {
    const { container } = render(<ContentStatus status={status} />)
    expect(screen.getByText(word)).toBeInTheDocument()
    const mark = container.querySelector('[aria-hidden="true"]')
    expect(mark).toHaveClass(dot, 'size-1.5', 'rounded-full')
  })

  it('draws a draft as a hollow dot and a muted word', () => {
    const { container } = render(<ContentStatus status="draft" />)
    expect(screen.getByText('Draft')).toHaveClass('text-muted-foreground')
    const mark = container.querySelector('[aria-hidden="true"]')
    expect(mark).toHaveClass('border', 'rounded-full')
    expect(mark?.className).not.toMatch(/bg-status/)
  })
})
