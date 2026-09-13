import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderRoute } from '../render'

describe('the project sections', () => {
  it('lists Media between Documents and Components, carrying the environment', async () => {
    await renderRoute('/p/acme/media?env=staging')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    const links = within(sections).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'Documents',
      'Media',
      'Components',
      'Settings',
    ])
    expect(within(sections).getByRole('link', { name: 'Media' })).toHaveAttribute(
      'href',
      '/p/acme/media?env=staging',
    )
  })

  it('marks Media as the current section, and nothing else', async () => {
    await renderRoute('/p/acme/media')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Media' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Media')
  })
})
