import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { SeoCards } from '@/components/preview/seo-cards'
import type { Seo } from '@/lib/preview/seo'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'

const EMPTY: Seo = {
  title: null,
  description: null,
  ogImage: null,
  canonical: null,
  noIndex: false,
}

describe('SeoCards', () => {
  it('shows the document key in the title slot, muted, while there is no title', () => {
    renderWithProviders(<SeoCards seo={EMPTY} documentKey="pages/about" slug={fx.project.slug} />)

    // Twice: the Google card and the Open Graph card both have a title slot.
    expect(screen.getAllByText('pages/about').length).toBeGreaterThanOrEqual(1)
  })

  it('shows example.com/<documentKey> where there is no canonical', () => {
    renderWithProviders(<SeoCards seo={EMPTY} documentKey="pages/about" slug={fx.project.slug} />)

    expect(screen.getByText('example.com/pages/about')).toBeInTheDocument()
  })

  it('shows the canonical URL where there is one, with its scheme stripped', () => {
    renderWithProviders(
      <SeoCards
        seo={{ ...EMPTY, canonical: 'https://acme.com/about' }}
        documentKey="pages/about"
        slug={fx.project.slug}
      />,
    )

    // The URL line and the Open Graph card's domain line both show it.
    expect(screen.getAllByText(/acme\.com/).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/https:\/\//)).toBeNull()
  })

  it('warns past the title limit but does not refuse', () => {
    renderWithProviders(
      <SeoCards
        seo={{ ...EMPTY, title: 'x'.repeat(64) }}
        documentKey="pages/about"
        slug={fx.project.slug}
      />,
    )

    expect(screen.getByText('64 / 60')).toBeInTheDocument()
    // Both counters carry a live region — one mounted per counter, always,
    // toggling only its text (M10) — so it is the *content* of one of them
    // that says the title is over, not whether the role exists at all.
    const statuses = screen.getAllByRole('status')
    expect(statuses.some((status) => /cut/i.test(status.textContent ?? ''))).toBe(true)
  })

  it('does not warn under the limit', () => {
    renderWithProviders(
      <SeoCards
        seo={{ ...EMPTY, title: 'A short title' }}
        documentKey="pages/about"
        slug={fx.project.slug}
      />,
    )

    expect(screen.getByText('13 / 60')).toBeInTheDocument()
    // Present either way (M10) — a live region inserted at the same moment
    // its text appears is announced unreliably — but empty while both
    // counters are under their limit.
    for (const status of screen.getAllByRole('status')) {
      expect(status).toHaveTextContent('')
    }
  })

  it('says a noIndex page is excluded', () => {
    renderWithProviders(
      <SeoCards
        seo={{ ...EMPTY, noIndex: true }}
        documentKey="pages/about"
        slug={fx.project.slug}
      />,
    )

    expect(screen.getByText('Excluded from search results.')).toBeInTheDocument()
  })

  it('says nothing about exclusion for an ordinary page', () => {
    renderWithProviders(<SeoCards seo={EMPTY} documentKey="pages/about" slug={fx.project.slug} />)

    expect(screen.queryByText('Excluded from search results.')).toBeNull()
  })

  it('draws with only a subset of the five present', () => {
    renderWithProviders(
      <SeoCards
        seo={{ ...EMPTY, description: 'A page about us.' }}
        documentKey="pages/about"
        slug={fx.project.slug}
      />,
    )

    expect(screen.getAllByText('A page about us.').length).toBeGreaterThanOrEqual(1)
  })
})
