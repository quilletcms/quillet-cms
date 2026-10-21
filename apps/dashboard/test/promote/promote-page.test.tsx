import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

const ALL = '/p/acme/promote?from=staging'

/** Default-variant buttons are the violet ones (spec §4), and a view has one. */
const violet = () => Array.from(document.querySelectorAll<HTMLElement>('button.bg-action'))

/** The footer, by the slot it carries in both its forms. */
const footer = () => document.querySelector<HTMLElement>('[data-slot="promote-footer"]')

/** Runs the compare the address describes and waits for its table. */
async function compare(path = ALL) {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'Compare' }))
  await screen.findByRole('table')
  return rendered
}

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

  it('keeps Compare out of the violet while a promotion is running', async () => {
    server.use(
      http.post('/api/v1/projects/:project/envs/:env/promote', async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    )
    await compare()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    await userEvent.click(await screen.findByRole('button', { name: copy.promote.promoteCount(2) }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.promote.confirm }))

    await screen.findByRole('progressbar', { name: copy.promote.promotingOf(0, 2) })
    // The run is the next step, so nothing on the page is violet.
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(violet()).toEqual([])
  })

  it('puts the footer last in the comparison’s own section, inside the page’s column', async () => {
    await compare()

    const pinned = footer()!
    expect(pinned).toHaveClass('sticky', 'bottom-0')
    // Bounded by the section that holds the table: it rests in the flow under
    // the last row when scrolled to the end, rather than over anything after.
    const section = pinned.parentElement!
    expect(section.tagName).toBe('SECTION')
    expect(section.lastElementChild).toBe(pinned)
    expect(within(section).getByRole('table')).toBeInTheDocument()
    // And that section is a child of the page's capped column, which the
    // heading's container is.
    const column = screen.getByRole('heading', { level: 1, name: 'Promote' }).closest('.max-w-5xl')
    expect(column).not.toBeNull()
    expect(section.parentElement).toBe(column)
  })

  it('keeps a row reached with Tab clear of the footer', async () => {
    await compare()

    // jsdom does no scrolling, so the rule is what is asserted: everything in
    // the table's body keeps a bottom scroll margin taller than the footer.
    expect(footer()!.parentElement).toHaveClass('[&_tbody_*]:scroll-mb-40')
  })

  it('keeps recent promotions in a card under the comparison, named for the environment', async () => {
    await compare()

    // The environment's name, as the switcher and To show it, not its key.
    const recent = screen.getByRole('region', { name: copy.promote.recentInto('Main') })
    expect(recent).toHaveClass('rounded-xl', 'border', 'bg-card')
    const setup = screen.getByRole('form', { name: 'What to compare' })
    const section = footer()!.parentElement!
    // Setup, then the comparison, then the trail; and the trail is outside
    // the section the sticky footer is bounded by.
    expect(setup.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section.contains(recent)).toBe(false)
  })

  it('shows the folder field’s example as its placeholder', async () => {
    await renderRoute(ALL)

    expect(await screen.findByLabelText('Folder')).toHaveAttribute(
      'placeholder',
      'Everything, or a folder like landing/',
    )
  })
})
