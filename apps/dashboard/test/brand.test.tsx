import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { renderRoute, renderWithProviders } from './render'
import { QuilletLogo, QuilletMark } from '@/components/brand/logo'
import { APP_NAME } from '@/lib/use-document-title'
import { copy } from '@/lib/copy'

describe('the logo', () => {
  it('is a picture that says nothing and a word that says everything', () => {
    const { container } = renderWithProviders(<QuilletLogo />)

    // One accessible name between them: the word. A mark announced as "Quillet"
    // beside the word "Quillet" is the product named twice.
    expect(screen.getByText(APP_NAME)).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('draws the same nib the browser tab is given', () => {
    const { container } = renderWithProviders(<QuilletMark />)
    const svg = container.querySelector('svg')!
    const favicon = readFileSync(join(import.meta.dirname, '..', 'public', 'favicon.svg'), 'utf8')

    // The path is built from `mark.ts` in both places, so this is the assertion
    // that the generated file was regenerated after the shape last moved. It is
    // what lets `npm run icons` stay out of the build: a mark that changed
    // without being redrawn fails here rather than shipping as a stale icon.
    const drawn = svg.querySelector('path')!.getAttribute('d')!
    expect(favicon).toContain(drawn)
  })

  it('takes somebody back to their projects from inside one', async () => {
    await renderRoute('/p/acme/content')

    // The mark in the header's corner, named for where it goes (spec §3.1).
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('link', { name: 'All projects' })).toHaveAttribute('href', '/')
  })

  it('says which application failed to open, on the screens with no chrome', async () => {
    await renderRoute('/p/nope/content')

    const main = screen.getByRole('main')
    expect(within(main).getByText(APP_NAME)).toBeInTheDocument()
  })
})

describe('the browser tab', () => {
  it('is named after the page rather than after the product', async () => {
    await renderRoute('/')
    await waitFor(() => expect(document.title).toBe(`Projects · ${APP_NAME}`))
  })

  it('names the section and the project it is in', async () => {
    await renderRoute('/p/acme/media')
    await waitFor(() => expect(document.title).toBe(`Media · Acme · ${APP_NAME}`))
  })

  it('is the project alone where the section is the project', async () => {
    await renderRoute('/p/acme/content')
    await waitFor(() => expect(document.title).toBe(`Acme · ${APP_NAME}`))
  })

  it('names the sign-in page for somebody with several tabs open', async () => {
    await renderRoute('/login')
    await waitFor(() => expect(document.title).toBe(`${copy.signIn} · ${APP_NAME}`))
  })

  it('falls back to the product where a route never became a page', async () => {
    await renderRoute('/nowhere-at-all')
    await waitFor(() => expect(document.title).toBe(`Page not found · ${APP_NAME}`))
  })
})

/**
 * The icons are files rather than markup, so nothing that renders the dashboard
 * can prove they are there. This is what notices a rename, a `public/` folder
 * dropped from a build, or an `index.html` pointing at a file that was never
 * generated — each of which shows up in production as the browser's blank page
 * icon and nowhere else.
 */
describe('the icons the browser asks for', () => {
  const root = join(import.meta.dirname, '..')
  const html = readFileSync(join(root, 'index.html'), 'utf8')

  it.each(['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'site.webmanifest'])(
    'ships %s and links to it',
    (file) => {
      expect(html).toContain(`href="/${file}"`)
      expect(readFileSync(join(root, 'public', file)).length).toBeGreaterThan(0)
    },
  )

  it('offers an installed application the two sizes a launcher wants', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'public', 'site.webmanifest'), 'utf8')) as {
      icons: { src: string; sizes: string }[]
    }

    for (const icon of manifest.icons) {
      expect(readFileSync(join(root, 'public', icon.src.slice(1))).length).toBeGreaterThan(0)
    }
    expect(manifest.icons.map((icon) => icon.sizes)).toContain('512x512')
  })
})
