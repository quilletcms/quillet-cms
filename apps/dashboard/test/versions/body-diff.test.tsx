import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BodyDiff } from '@/components/versions/body-diff'

describe('BodyDiff', () => {
  it('labels both panes with the environment and the version', () => {
    render(
      <BodyDiff
        type="json"
        left={{ label: 'prod · v3', body: { headline: 'Live' } }}
        right={{ label: 'staging · v7', body: { headline: 'Next' } }}
      />,
    )
    expect(screen.getByText('prod · v3')).toBeInTheDocument()
    expect(screen.getByText('staging · v7')).toBeInTheDocument()
  })

  it('draws the sentence rather than an empty pane for a side that holds nothing', () => {
    render(
      <BodyDiff
        type="json"
        left={{ label: 'prod', body: null, absent: 'Nothing in prod.' }}
        right={{ label: 'staging · v7', body: { headline: 'Next' } }}
      />,
    )
    // An empty editor and a document that is genuinely empty look the same;
    // the sentence is what tells them apart (§9.4).
    expect(screen.getByText('Nothing in prod.')).toBeInTheDocument()
  })

  it('is read-only on both sides', () => {
    render(
      <BodyDiff
        type="md"
        left={{ label: 'a', body: '# One' }}
        right={{ label: 'b', body: '# Two' }}
      />,
    )
    for (const editor of screen.getAllByRole('textbox')) {
      expect(editor).toHaveAttribute('aria-readonly', 'true')
    }
  })

  it('names the two panes for a screen reader', () => {
    render(
      <BodyDiff
        type="text"
        left={{ label: 'prod · v3', body: 'one' }}
        right={{ label: 'staging · v7', body: 'two' }}
      />,
    )
    expect(
      screen.getByRole('group', { name: 'prod · v3 compared with staging · v7' }),
    ).toBeInTheDocument()
  })
})
