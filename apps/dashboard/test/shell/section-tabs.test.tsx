import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderRoute } from '../render'

describe('the project sections', () => {
  it('lists the six sections in order, carrying the environment', async () => {
    await renderRoute('/p/acme/media?env=staging')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    const links = within(sections).getAllByRole('link')
    // Promote sits between Components and Settings, and there is no Schemas
    // item for it to sit after (R13). Data lakes sits directly after Content,
    // beside the copies a lake is made of (data lakes spec §16.12).
    expect(links.map((link) => link.textContent)).toEqual([
      'Content',
      'Data lakes',
      'Media',
      'Components',
      'Promote',
      'Settings',
    ])
    // Every one of them: a tab that dropped `?env=` would quietly move
    // somebody from staging back to main.
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/p/acme/content?env=staging',
      '/p/acme/lakes?env=staging',
      '/p/acme/media?env=staging',
      '/p/acme/components?env=staging',
      '/p/acme/promote?env=staging',
      '/p/acme/settings?env=staging',
    ])
  })

  it('marks Media as the current section, and nothing else', async () => {
    await renderRoute('/p/acme/media')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Media' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('marks Data lakes current on a lake’s own page', async () => {
    await renderRoute('/p/acme/lakes/checkout-errors')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    // The list is the parent of every lake's page, as Content is of every
    // document's, so the section stays current while one lake is open.
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Data lakes' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('underlines the current section in the action colour, and only that one', async () => {
    await renderRoute('/p/acme/media')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    // The class is on every tab and only takes effect on the current one:
    // the underline is drawn by `aria-current`, the same attribute a screen
    // reader reads, so the two cannot disagree.
    const media = within(sections).getByRole('link', { name: 'Media' })
    expect(media).toHaveClass('border-b-2', 'aria-[current=page]:border-action')
    expect(within(sections).getByRole('link', { name: 'Content' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('is a row across the page that scrolls on its own when it does not fit', async () => {
    await renderRoute('/p/acme/media')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(sections).toHaveClass('overflow-x-auto')
    expect(within(sections).getByRole('list')).toHaveClass('flex')
    // Under the header, not inside it and not in a panel beside the page.
    expect(screen.getByRole('banner')).not.toContainElement(sections)
    expect(await screen.findByRole('complementary', { name: 'Project' })).not.toContainElement(
      sections,
    )
  })
})
