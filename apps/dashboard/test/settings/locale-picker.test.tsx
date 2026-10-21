import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { FAILED, LocalePicker, LOADING, NO_MATCH } from '@/components/settings/locale-picker'
import { FieldLayout } from '@/components/form/field'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { renderWithProviders } from '../render'

/** The picker as a field owns it: the value lives outside and every edit comes back. */
function renderPicker(initial: string[] = ['en-US']) {
  const seen: { value: string[] } = { value: initial }
  function Harness() {
    const [value, setValue] = useState(initial)
    seen.value = value
    return (
      <FieldLayout label="Locales" help="Search the list.">
        {(wiring) => (
          <LocalePicker value={value} onChange={setValue} label="Locales" wiring={wiring} />
        )}
      </FieldLayout>
    )
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('the locale picker', () => {
  it('is a labelled combobox whose help still describes it', () => {
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    expect(box).toHaveAccessibleDescription('Search the list.')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(box).not.toHaveAttribute('aria-controls')
  })

  it('searches by English name, native name and tag', async () => {
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'deutsch')
    expect(await screen.findByRole('option', { name: /· de-CH$/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /· de-DE$/ })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await userEvent.clear(box)
    await userEvent.type(box, 'zh-TW')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await userEvent.clear(box)
    await userEvent.type(box, 'klingon')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(NO_MATCH)
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  it('aims at the first match, arrows without leaving either end, and Enter picks', async () => {
    const { seen } = renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'french')
    // Typing is aiming: the best match is highlighted before any arrow.
    const [frCA, frFR] = screen.getAllByRole('option')
    expect(box).toHaveAttribute('aria-activedescendant', frCA.id)
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute('aria-activedescendant', frFR.id)
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute('aria-activedescendant', frFR.id)
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(box).toHaveAttribute('aria-activedescendant', frCA.id)
    await userEvent.keyboard('{Enter}')
    expect(seen.value).toEqual(['en-US', 'fr-CA'])
    expect(
      within(screen.getByRole('list', { name: 'Chosen locales' })).getByText('French (Canada)'),
    ).toBeInTheDocument()
  })

  it('leaves Enter to the form while nothing is highlighted, and Escape closes', async () => {
    const { seen } = renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.click(box)
    await screen.findByRole('listbox')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Enter}')
    expect(seen.value).toEqual(['en-US'])
    await userEvent.keyboard('{Escape}')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  // An arrow over an empty list used to aim at `-1`, and the catalogue arriving
  // turned that into an `aria-activedescendant` pointing at no element at all:
  // nothing highlighted, Enter doing nothing, and a promise to a screen reader
  // that cannot be kept until the next arrow press heals it.
  it('aims at nothing while there is nothing to aim at', async () => {
    let release: (() => void) | undefined
    server.use(
      http.get('/api/v1/locales', async () => {
        await new Promise<void>((resolve) => {
          release = resolve
        })
        return HttpResponse.json({ items: fx.locales })
      }),
    )
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.click(box)
    expect(screen.getByRole('status')).toHaveTextContent(LOADING)
    await userEvent.keyboard('{ArrowUp}')

    await waitFor(() => expect(release).toBeDefined())
    release?.()
    await screen.findByRole('listbox')
    expect(box).not.toHaveAttribute('aria-activedescendant')
  })

  // Choosing closes the list and leaves the box focused, so focusing it again
  // is nothing new: a click on the field's empty space has to open the list
  // the way a click on the input does, or it does nothing at all.
  it('opens again from a click on the empty part of the field', async () => {
    renderPicker()
    const box = screen.getByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'french')
    await userEvent.click(screen.getAllByRole('option')[0])
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box).toHaveFocus()

    const field = box.closest('[data-slot="token-field"]')
    if (!(field instanceof HTMLElement)) throw new Error('The box has no token field around it.')
    await userEvent.click(field)
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-expanded', 'true')
  })

  it('removes a chip from its own button, and offers the locale again', async () => {
    const { seen } = renderPicker(['en-US', 'de-DE'])
    const chip = await screen.findByRole('button', { name: 'Remove German (Germany)' })
    // A name and its tag, in that order and each once.
    expect(chip.closest('li')).toHaveTextContent(/^German \(Germany\)de-DE$/)
    await userEvent.click(chip)
    expect(seen.value).toEqual(['en-US'])
    await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'germ')
    expect(await screen.findByRole('option', { name: /· de-DE$/ })).toBeInTheDocument()
  })

  /**
   * A chip whose name is not known is its tag, and the tag only once.
   *
   * The name falls back to the tag while the catalogue is on its way and stays
   * there when it never arrives, so a chip that always drew both would read
   * "en-US en-US" — the same word twice, in two sizes — for as long as the
   * failure lasts.
   *
   * The failed catalogue stands for the pending one as well: both reach the
   * chip through the same `localeName` fallback and the same `name !== tag`
   * guard, so there is one branch here rather than two, and a second test of
   * the loading case would exercise the identical line.
   */
  it('names an unnamed chip once, and keeps it removable', async () => {
    server.use(
      http.get('/api/v1/locales', () =>
        HttpResponse.json({ error: 'internal', message: 'Not today.' }, { status: 500 }),
      ),
    )
    renderPicker(['en-US'])
    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    const chip = screen.getByRole('button', { name: 'Remove en-US' })
    expect(chip.closest('li')).toHaveTextContent(/^en-US$/)
  })

  // A field low in the window opened its list past the bottom edge, where
  // nobody typing into it could see what they were choosing from.
  it('scrolls its popup into view once the list has arrived in it', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    try {
      renderPicker()
      await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'french')
      const list = await screen.findByRole('listbox', { name: 'Locales' })
      // Capped, with its own scrolling, so the box is never taller than the
      // window can show and `nearest` never pushes the field out of sight.
      expect(list).toHaveClass('max-h-60', 'overflow-y-auto')
      const popup = scrolled.mock.contexts.at(-1) as Element | undefined
      expect(popup?.contains(list)).toBe(true)
      expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' })
    } finally {
      scrolled.mockRestore()
    }
  })
})
