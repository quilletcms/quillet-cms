import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { copy } from '@/lib/copy'
import { windowWidth } from '../window-width'

const HERO = '/p/acme/content/landing/hero?locale=en-US'
const INTRO = '/p/acme/content/docs/intro?locale=en-US'

/** The bar the breadcrumb opens, as every editor test finds it. */
const pageBar = () => screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
const saveButton = () => screen.getByRole('button', { name: 'Save' })

/** Whether `a` comes before `b` in the document, which is the order on screen. */
const before = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

/** Every document save the screen sends, counted off the wire. */
function countSaves(): { count: number; bodies: unknown[] } {
  const sent: { count: number; bodies: unknown[] } = { count: 0, bodies: [] }
  const record = ({ request }: { request: Request }) => {
    if (request.method !== 'PUT' || !request.url.includes('/documents/')) return
    sent.count += 1
    void request
      .clone()
      .json()
      .then((body: unknown) => sent.bodies.push(body))
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

/** Opens the Preview menu and hands back what is in it. */
async function openPreviewMenu() {
  await userEvent.click(await within(pageBar()).findByRole('button', { name: 'Preview' }))
  return screen.findByRole('menu')
}

/** The status pill: the word is on it, the version is in its tooltip. */
async function versionTip(word: string) {
  const pill = within(pageBar()).getByText(word).closest('[tabindex]') as HTMLElement
  act(() => pill.focus())
  return (await screen.findByRole('tooltip')).textContent
}

beforeEach(() => {
  // Wide enough that the preview sits beside the editor rather than in tabs.
  window.localStorage.clear()
})

describe("the editor's page bar", () => {
  it('says where the document stands and in which locale, after the breadcrumb and before the actions', async () => {
    await renderRoute(HERO)
    const bar = pageBar()
    const pill = await within(bar).findByText('Draft')
    const locale = within(bar).getByRole('combobox', { name: 'Locale' })
    const history = within(bar).getByRole('button', { name: 'History' })
    const preview = within(bar).getByRole('button', { name: 'Preview' })
    const save = within(bar).getByRole('button', { name: 'Save' })
    const publish = within(bar).getByRole('button', { name: 'Publish' })

    expect(before(screen.getByRole('navigation', { name: 'Breadcrumb' }), pill)).toBe(true)
    expect(before(pill, locale)).toBe(true)
    expect(before(locale, history)).toBe(true)
    expect(before(history, preview)).toBe(true)
    expect(before(preview, save)).toBe(true)
    expect(before(save, publish)).toBe(true)
    // Save is still the metadata form's own submit, from up here.
    expect(save).toHaveAttribute('type', 'submit')
    expect(save).toHaveAttribute('form', 'document-metadata')
  })

  it('keeps the version number in the pill’s tooltip', async () => {
    await renderRoute(HERO)
    await within(pageBar()).findByText('Draft')
    expect(within(pageBar()).queryByText('v1')).toBeNull()
    expect(await versionTip('Draft')).toContain('Version 1')
  })

  it('says a published document has changed since, in the editor’s longer words', async () => {
    const id = documentId('landing/hero', 'en-US')
    state.documents.set(id, { ...state.documents.get(id)!, version: 3, publishedVersion: 2 })
    await renderRoute(HERO)

    expect(await within(pageBar()).findByText('Changed since published')).toBeInTheDocument()
    expect(await versionTip('Changed since published')).toContain(
      'Version 3 · version 2 is published',
    )
  })
})

describe('the page bar below 1280 px', () => {
  // Below 1280 px History and Preview are icons — at 1024 with the panel
  // open, the bar has no room for their words beside the breadcrumb, Save and
  // Publish (spec §5.3). Their names stay on the buttons, and come up as
  // tooltips for the pointer.
  it('names the icon-only buttons in tooltips', async () => {
    windowWidth(1024)
    await renderRoute(HERO)
    const history = await within(pageBar()).findByRole('button', { name: 'History' })
    expect(within(history).getByText('History')).toHaveClass('max-xl:sr-only')
    expect(within(pageBar()).getByText('Preview')).toHaveClass('max-xl:sr-only')
    act(() => history.focus())
    expect(await screen.findByRole('tooltip')).toHaveTextContent('History')
  })

  it('shows no tooltip where the words are on the button', async () => {
    windowWidth(1440)
    await renderRoute(HERO)
    const history = await within(pageBar()).findByRole('button', { name: 'History' })
    act(() => history.focus())
    // Long enough for a tooltip with no delay to have opened, had it been going to.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // The tooltip is always there and only its opening depends on the width: a
  // trigger wrapped and unwrapped as the window crossed 1280 px was a new
  // button each time, and the focus on the old one was lost with it.
  it('keeps focus on the button as the window crosses 1280 px', async () => {
    const resize = windowWidth(1440)
    await renderRoute(HERO)
    const history = await within(pageBar()).findByRole('button', { name: 'History' })
    act(() => history.focus())

    resize(1024)
    expect(history).toBeInTheDocument()
    expect(history).toHaveFocus()
    resize(1440)
    expect(history).toBeInTheDocument()
    expect(history).toHaveFocus()
  })
})

describe('the Preview menu', () => {
  it('holds the content preview and the website preview', async () => {
    await renderRoute(HERO)
    const menu = await openPreviewMenu()
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'Content preview' }),
    ).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'On website' })).toBeInTheDocument()
  })

  it('offers the website preview unavailable, and says why, without a preview URL', async () => {
    await renderRoute(HERO)
    const menu = await openPreviewMenu()
    const item = within(menu).getByRole('menuitem', { name: 'On website' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveAccessibleDescription(copy.setPreviewUrlFirst)
    expect(within(menu).getByText(copy.setPreviewUrlFirst)).toBeVisible()
  })

  it('opens the website preview in a new tab where there is a preview URL', async () => {
    const tab = { location: { replace: vi.fn() }, close: vi.fn(), opener: {} as unknown }
    const open = vi.fn(() => tab)
    vi.stubGlobal('open', open)
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    await renderRoute('/p/acme/content/landing/hero?env=staging&locale=en-US')
    const menu = await openPreviewMenu()
    const item = within(menu).getByRole('menuitem', { name: 'On website' })
    await waitFor(() => expect(item).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(item)

    expect(open).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledTimes(1))
  })
})

describe('the details column', () => {
  it('draws the metadata as cards: Details, Publishing and Change note', async () => {
    await renderRoute(HERO)
    const aside = await screen.findByRole('complementary', { name: 'About this document' })
    const details = within(aside).getByRole('region', { name: 'Details' })
    const publishing = within(aside).getByRole('region', { name: 'Publishing' })
    const note = within(aside).getByRole('region', { name: 'Change note' })

    expect(within(details).getByLabelText('Title')).toBeInTheDocument()
    expect(within(details).getByLabelText('Order')).toBeInTheDocument()
    expect(within(details).getByLabelText('Tags')).toBeInTheDocument()
    expect(within(publishing).getByRole('combobox', { name: 'Searchable' })).toBeInTheDocument()
    expect(within(note).getByLabelText('Message')).toBeInTheDocument()
    // The note is the last thing a save carries, so it is the last card.
    expect(before(publishing, note)).toBe(true)
  })

  it('still sends the change note with the save', async () => {
    const saves = countSaves()
    await renderRoute(HERO)
    const note = await screen.findByRole('region', { name: 'Change note' })
    await userEvent.type(within(note).getByLabelText('Message'), 'Fixed the headline')
    await userEvent.type(screen.getByLabelText('Title'), '!')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())

    await waitFor(() => expect(saves.bodies).toHaveLength(1))
    expect(saves.bodies[0]).toMatchObject({ message: 'Fixed the headline' })
  })
})

/**
 * Review Focus 3: Save lives in the page bar and submits a form in the
 * details column, so whatever the layout does to that column — a preview
 * beside the editor, or Expand hiding the column — one press is one save.
 */
describe('one save per press', () => {
  async function saveTwice() {
    const saves = countSaves()
    await userEvent.type(screen.getByLabelText('Title'), '!')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(saveButton())
    await screen.findByText('Saved.')
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))
    expect(saves.count).toBe(1)

    // The field is hidden while expanded, so the edit for the second save is
    // made through the form's own control before the shortcut.
    await userEvent.type(screen.getByLabelText('Title'), '?')
    await waitFor(() => expect(saveButton()).not.toHaveAttribute('aria-disabled'))
    await userEvent.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))
    expect(saves.count).toBe(2)
  }

  it('with the content preview open', async () => {
    await renderRoute(HERO)
    const menu = await openPreviewMenu()
    await userEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Content preview' }))
    expect(await screen.findByTitle('Preview')).toBeInTheDocument()

    await saveTwice()
  })

  it('with the Details column closed', async () => {
    await renderRoute(INTRO)
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    expect(screen.queryByRole('complementary', { name: 'About this document' })).toBeNull()

    await saveTwice()
  })
})
