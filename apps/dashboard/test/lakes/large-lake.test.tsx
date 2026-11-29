import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { MAX_LAKE_FIELDS } from '@/lib/lakes'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, seedLargeLake, state } from '../msw/state'
import { renderRoute } from '../render'

/**
 * A lake at the cap (nested lake paths: 10 000 fields) on the lake page and in
 * Add copies: drawn a window at a time, and still a table, still editable,
 * still able to say which row a refused save is about.
 */

const BIG = '/p/acme/lakes/big'
const ONE = '/api/v1/projects/:project/envs/:env/documents/*'

const table = () => screen.findByRole('table', { name: 'Fields' })
/** A field's input by the copy it points at; `bulk/copy-<i>` is field `i`'s. */
const input = (i: number) =>
  screen.getByRole('textbox', { name: copy.lakes.fieldInput(`bulk/copy-${i}`) })
const queryInput = (i: number) =>
  screen.queryByRole('textbox', { name: copy.lakes.fieldInput(`bulk/copy-${i}`) })
/** The box the rows scroll in: the table's parent. */
const scroller = async () => (await table()).parentElement as HTMLElement

function scrollTo(box: HTMLElement, top: number) {
  box.scrollTop = top
  fireEvent.scroll(box)
}

async function openBig(n = MAX_LAKE_FIELDS) {
  seedLakeWorld()
  seedLargeLake(n)
  await renderRoute(BIG)
  return table()
}

describe('a data lake of 10 000 fields', () => {
  it('draws a window of rows and says how many there are', async () => {
    const fields = await openBig()

    expect(fields).toHaveAttribute('aria-rowcount', '10001')
    const rows = within(fields).getAllByRole('row')
    // The header and a window, not ten thousand.
    expect(rows.length).toBeGreaterThan(10)
    expect(rows.length).toBeLessThan(60)
    expect(rows[0]).toHaveAttribute('aria-rowindex', '1')
    expect(rows[1]).toHaveAttribute('aria-rowindex', '2')
    expect(rows.slice(1).map((row) => row.getAttribute('aria-rowindex'))).toEqual(
      rows.slice(1).map((_, i) => String(i + 2)),
    )
    // Sorted by path, numbers by value: field0, field1, field2, …
    expect((within(rows[3]).getByRole('textbox') as HTMLInputElement).value).toBe('field2')
  })

  it('draws the rows further down once they are scrolled to', async () => {
    await openBig()
    const box = await scroller()
    expect(queryInput(5000)).toBeNull()

    // field5000 sorts 5001st (`field0`…`field9999`, by number): 5000 rows of 61 px above it.
    scrollTo(box, 5000 * 61)

    await waitFor(() => expect(queryInput(5000)).not.toBeNull())
    expect(queryInput(0)).toBeNull()
    const row = input(5000).closest('tr') as HTMLElement
    expect(row).toHaveAttribute('aria-rowindex', '5002')
  })

  it('keeps a row, and the focus in it, while the window moves past the rows above it', async () => {
    await openBig()
    const box = await scroller()
    const before = input(5)
    before.focus()

    // Twelve rows down: the window now starts below the first rows, and
    // field5 is still in it, one place nearer the top of what is drawn.
    scrollTo(box, 12 * 61)
    await waitFor(() => expect(queryInput(0)).toBeNull())

    expect(input(5)).toBe(before)
    expect(before).toHaveFocus()
  })

  it('keeps a path being typed, and its caret, when it is scrolled away and back', async () => {
    await openBig()
    const box = await scroller()

    await userEvent.clear(input(0))
    await userEvent.type(input(0), 'renamed')
    scrollTo(box, 5000 * 61)
    await waitFor(() => expect(queryInput(5000)).not.toBeNull())

    // Still drawn while out of view, with focus and the text in it.
    expect(input(0)).toHaveFocus()
    expect(input(0)).toHaveValue('renamed')
    await userEvent.type(input(0), '-more')

    scrollTo(box, 0)
    await waitFor(() => expect(queryInput(5000)).toBeNull())
    expect(input(0)).toHaveFocus()
    expect(input(0)).toHaveValue('renamed-more')
  })

  it('takes a Save refused by the API for a row out of view to that row', async () => {
    await openBig()
    server.use(
      http.put(ONE, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.field9500': 'Points at a schema.' },
          },
          { status: 422 },
        ),
      ),
    )
    await userEvent.clear(input(0))
    await userEvent.type(input(0), 'first')
    expect(queryInput(9500)).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(queryInput(9500)).toHaveFocus())
    expect(input(9500)).toHaveAccessibleDescription('Points at a schema.')
  })

  it('takes a Save the paths block to the first row that says why', async () => {
    await openBig()

    // Two rows with one path, both far below.
    await userEvent.clear(input(0))
    await userEvent.type(input(0), 'field9000')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    // The first of the two in the order drawn is the renamed row, which
    // moved down there when the click took focus off it: stored before
    // field9000, it sorts before it.
    await waitFor(() => expect(input(0)).toHaveFocus())
    expect(input(0)).toHaveAccessibleDescription(copy.lakes.pathTaken)
    const row = input(0).closest('tr') as HTMLElement
    expect(row).toHaveAttribute('aria-rowindex', String(9000 + 1))
  })

  it('lets go of a row once focus has left the table', async () => {
    await openBig()
    const box = await scroller()
    input(5).focus()
    screen.getByRole('button', { name: copy.lakes.addCopies }).focus()

    scrollTo(box, 5000 * 61)
    await waitFor(() => expect(queryInput(5000)).not.toBeNull())

    // Not drawn far from the window any more, so Shift+Tab into the table
    // from below lands in the rows on screen rather than jumping to it.
    expect(queryInput(5)).toBeNull()
  })

  it('keeps a row drawn while its menu is open, though nothing in the row has focus', async () => {
    await openBig()
    const box = await scroller()
    const trigger = screen.getByRole('button', { name: copy.lakes.rowActions('field0') })
    // Safari's click: the menu opens, the button it opened from never takes
    // focus. A `MouseEvent` named `pointerdown`, since jsdom has no
    // `PointerEvent` to carry the button Radix opens on.
    fireEvent(trigger, new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    const menu = await screen.findByRole('menu')
    expect(trigger).not.toHaveFocus()

    scrollTo(box, 5000 * 61)
    await waitFor(() => expect(queryInput(5000)).not.toBeNull())

    expect(screen.getByRole('menu')).toBe(menu)
    expect(queryInput(0)).not.toBeNull()
  })

  it('says where a row went when a Tab out of its path moved it', async () => {
    await openBig()
    await userEvent.clear(input(0))
    await userEvent.type(input(0), 'zzz')
    await userEvent.tab()

    // On to the row's copy, which went with the row to where `zzz` sorts.
    const link = screen.getByRole('link', { name: 'bulk/copy-0' })
    await waitFor(() => expect(link).toHaveFocus())
    expect(link.closest('tr')).toHaveAttribute('aria-rowindex', '10001')
    expect(screen.getByText(copy.lakes.movedToRow(10_001))).toHaveAttribute('aria-live', 'polite')
  })
})

/** Opens Add copies on a lake with the folder `bulk/` of `n` copies, plus `extra` keys, all ticked. */
async function pickFolder(n: number, extra: string[] = []) {
  seedLakeWorld()
  const keys = [...Array.from({ length: n }, (_, i) => `bulk/item-${i}`), ...extra]
  for (const key of keys) {
    const row = fx.documentView({ key, type: 'text', content: key, publishedVersion: 1 })
    state.documents.set(documentId(row.key, row.locale), row)
  }
  await renderRoute('/p/acme/lakes/onboarding')
  await userEvent.click(await screen.findByRole('button', { name: copy.lakes.addCopies }))
  const dialog = await screen.findByRole('dialog', { name: copy.lakes.addCopies })
  await waitFor(() => within(dialog).getByRole('group', { name: copy.lakes.copiesList }))
  await userEvent.selectOptions(
    within(dialog).getByRole('combobox', { name: copy.lakes.addFolder }),
    copy.lakes.folderOption('bulk/', keys.length),
  )
  await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.addFolderButton }))
  const paths = within(dialog).getByRole('region', { name: copy.lakes.fieldNames })
  return { dialog, paths }
}

describe('Add copies at 10 000', () => {
  it('says how many paths need fixing, and goes to the first however far down it is', async () => {
    // A copy and a copy inside it, ticked after 3 000 others: both paths clash.
    const { dialog, paths } = await pickFolder(3000, ['bulk/zz', 'bulk/zz/w'])
    const pathOf = (key: string) =>
      within(paths).queryByRole('textbox', { name: copy.lakes.fieldInput(key) })

    const add = within(dialog).getByRole('button', { name: 'Add 3 002 copies' })
    expect(add).toBeDisabled()
    expect(add).toHaveAccessibleDescription(copy.lakes.picksToFix(2))
    expect(pathOf('bulk/zz')).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.showFirstPick }))

    await waitFor(() => expect(pathOf('bulk/zz')).toHaveFocus())
    expect(pathOf('bulk/zz')).toHaveAttribute('aria-invalid', 'true')
  }, 30_000)

  it('hands focus to the next pick after a removal, though that pick was not drawn', async () => {
    const { paths } = await pickFolder(3000)
    const remove = (key: string) =>
      within(paths).queryByRole('button', { name: copy.lakes.removePick(key) })
    const first = remove('bulk/item-0') as HTMLElement
    first.focus()
    const box = first.closest('[data-pick]')?.parentElement?.parentElement as HTMLElement

    // Far down the list: the first pick stays drawn, the one after it does not.
    scrollTo(box, 2000 * 64)
    await waitFor(() => expect(remove('bulk/item-1')).toBeNull())
    await userEvent.click(first)

    await waitFor(() => expect(remove('bulk/item-1')).toHaveFocus())
  }, 30_000)

  it('draws a folder of thousands of picks a window at a time', async () => {
    seedLakeWorld()
    const folder = Array.from({ length: 3000 }, (_, i) =>
      fx.documentView({
        key: `bulk/item-${i}`,
        type: 'text',
        content: `Item ${i}`,
        publishedVersion: 1,
      }),
    )
    for (const row of folder) state.documents.set(documentId(row.key, row.locale), row)
    await renderRoute('/p/acme/lakes/onboarding')
    await userEvent.click(await screen.findByRole('button', { name: copy.lakes.addCopies }))
    const dialog = await screen.findByRole('dialog', { name: copy.lakes.addCopies })
    await waitFor(() => within(dialog).getByRole('group', { name: copy.lakes.copiesList }))

    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: copy.lakes.addFolder }),
      'bulk/ (3 000)',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.addFolderButton }))

    expect(within(dialog).getByRole('status')).toHaveTextContent('Added 3 000 copies from bulk/.')
    const paths = within(
      within(dialog).getByRole('region', { name: copy.lakes.fieldNames }),
    ).getAllByRole('textbox')
    expect(paths.length).toBeGreaterThan(5)
    expect(paths.length).toBeLessThan(40)
    expect(within(dialog).getByRole('button', { name: 'Add 3 000 copies' })).toBeEnabled()
  }, 30_000)
})
