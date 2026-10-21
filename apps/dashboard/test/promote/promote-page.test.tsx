import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

const ALL = '/p/acme/promote?from=staging'

/** Default-variant buttons are the violet ones (spec §4), and a view has one. */
const violet = () => Array.from(document.querySelectorAll<HTMLElement>('button.bg-action'))

/** The element that scrolls the page: the shell's `main#content`. */
const scroller = () => document.getElementById('content') as HTMLElement

/** The class that caps an element's width, from the nearest ancestor that has one. */
function maxWidthOf(element: Element): string | undefined {
  const capped = element.closest('[class*="max-w-"]')
  return capped?.className.split(/\s+/).find((name) => /^max-w-/.test(name))
}

/**
 * jsdom has no layout, so every element is 0 px tall. The footer is given a
 * height of its own here, so the padding the page sets can be told apart from
 * nothing at all.
 */
function footerIs(height: number) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.slot === 'promote-footer' ? height : 0
  })
}

/** Runs the compare the address describes and waits for its table. */
async function compare(path = ALL) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the promote page', () => {
  it('starts with a page header, and has no panel', async () => {
    await renderRoute(ALL)

    expect(await screen.findByRole('heading', { level: 1, name: 'Promote' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Compare two environments, then move the documents you choose from one into the other.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
  })

  it('reads the setup as From → To, then Folders, with Compare at the end', async () => {
    await renderRoute(ALL)

    const setup = await screen.findByRole('form', { name: 'What to compare' })
    expect(setup).toHaveClass('rounded-xl', 'border', 'bg-card')
    expect(screen.getByLabelText('From')).toHaveValue('staging')
    expect(screen.getByLabelText('To')).toHaveValue('main')
    expect(screen.getByRole('heading', { name: 'Folders' })).toBeInTheDocument()
    // The per-folder locales and "Add folder" stay under the first folder.
    expect(screen.getByRole('group', { name: 'Locales' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add folder' })).toBeInTheDocument()
  })

  it('keeps Compare the one violet button until a comparison is on screen', async () => {
    await renderRoute(ALL)

    const button = await screen.findByRole('button', { name: 'Compare' })
    expect(violet()).toEqual([button])
    // No footer before anything has been compared: there is nothing to select.
    expect(screen.queryByRole('button', { name: copy.promote.promoteCount(0) })).toBeNull()
  })

  it('hands the violet to the footer once a comparison is on screen', async () => {
    await compare()

    const promote = screen.getByRole('button', { name: copy.promote.promoteCount(0) })
    expect(violet()).toEqual([promote])
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
  })

  it('leaves Compare violet for a viewer, whose footer promotes nothing', async () => {
    state.role = 'viewer'
    await compare()

    expect(screen.getByText(copy.promote.viewersCanCompare)).toBeInTheDocument()
    expect(violet()).toEqual([screen.getByRole('button', { name: 'Compare' })])
  })

  it('holds the footer inside the page’s own width', async () => {
    await compare()

    const page = screen.getByRole('heading', { level: 1, name: 'Promote' })
    const footer = screen
      .getByRole('button', { name: copy.promote.promoteCount(0) })
      .closest('[data-slot="promote-footer"]')
    expect(footer).not.toBeNull()
    expect(maxWidthOf(page)).toBe('max-w-5xl')
    expect(maxWidthOf(footer!)).toBe(maxWidthOf(page))
  })

  it('pads the end of the page by the footer’s height while the footer is up', async () => {
    footerIs(96)
    const { router } = await renderRoute(ALL)
    await screen.findByRole('button', { name: 'Compare' })
    expect(scroller().style.paddingBottom).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await screen.findByRole('table')
    // The last row scrolls clear of the footer instead of ending under it.
    await waitFor(() => expect(scroller().style.paddingBottom).toBe('96px'))

    // And the padding goes with the footer: the next page is not left short.
    await act(() => router.navigate({ to: '/p/$project/content', params: { project: 'acme' } }))
    await waitFor(() => expect(scroller().style.paddingBottom).toBe(''))
  })

  it('follows the footer when it changes height', async () => {
    let resized: (() => void) | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    footerIs(96)
    await compare()
    await waitFor(() => expect(scroller().style.paddingBottom).toBe('96px'))

    // A narrow window wraps the footer onto a second line.
    footerIs(140)
    act(() => resized?.())
    expect(scroller().style.paddingBottom).toBe('140px')
  })

  it('keeps recent promotions in a card under the setup', async () => {
    await renderRoute(ALL)

    const recent = await screen.findByRole('region', { name: copy.promote.recentInto('main') })
    expect(recent).toHaveClass('rounded-xl', 'border', 'bg-card')
    const setup = screen.getByRole('form', { name: 'What to compare' })
    expect(setup.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
