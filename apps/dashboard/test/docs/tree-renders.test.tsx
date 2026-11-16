import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, memo, type ComponentProps } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'

/**
 * How many times each row's body was drawn, by the label the tree gives it.
 *
 * The rows are replaced with counting twins that are memoised the way the
 * real ones are and render the real body underneath. So a count here is a
 * count of the times the *tree* handed a row new props — which is exactly the
 * thing an arrow press must not do to the thirty-eight rows it did not touch.
 */
const renders = new Map<string, number>()

vi.mock('@/components/docs/tree-node', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/docs/tree-node')>()
  // `memo(fn)` is an object whose `type` is the plain component, so the twin
  // can draw the same body while being the thing whose renders are counted.
  // That shape is React's own rather than a public API — true on 19; if an
  // upgrade breaks this file, this is where to look.
  const count = (label: string) => renders.set(label, (renders.get(label) ?? 0) + 1)
  return {
    ...actual,
    FolderRow: memo(function CountedFolderRow(props: ComponentProps<typeof actual.FolderRow>) {
      count(props.label)
      return createElement(actual.FolderRow.type, props)
    }),
    DocumentRow: memo(function CountedDocumentRow(
      props: ComponentProps<typeof actual.DocumentRow>,
    ) {
      count(props.document.key.split('/').pop() ?? props.document.key)
      return createElement(actual.DocumentRow.type, props)
    }),
  }
})

/** A folder and two documents under `docs/`, beside the seed's `docs/intro`. */
beforeEach(() => {
  renders.clear()
  for (const key of ['docs/guides/a', 'docs/outro']) {
    state.documents.set(
      documentId(key, 'en-US'),
      fx.documentView({ key, type: 'md', content: '#' }),
    )
  }
})

describe('what an arrow press re-renders', () => {
  it('re-renders only the two rows whose tab stop moved', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const tree = await screen.findByRole('tree', { name: 'Documents' })
    // A folder, then two documents: the level is settled once the folder has
    // its count and the documents are on screen.
    await within(tree).findByRole('treeitem', { name: 'guides' })
    await within(tree).findByRole('treeitem', { name: 'outro' })
    // The rows of `docs/`, which is open, among the top level around them.
    const rows = within(tree)
      .getAllByRole('treeitem')
      .filter((row) => row.getAttribute('aria-level') === '2')
    expect(rows).toHaveLength(3)
    // The tab stop starts on the tree's first row, which is a level out.
    rows[0].focus()
    await waitFor(() => expect(rows[0]).toHaveAttribute('tabindex', '0'))
    renders.clear()

    await userEvent.keyboard('{ArrowDown}')
    expect(rows[1]).toHaveFocus()

    // The row that lost the tab stop and the row that gained it, once each,
    // and nothing else: the third row was handed the same props as before.
    const name = (row: HTMLElement) => row.getAttribute('aria-label') ?? ''
    expect(Object.fromEntries(renders)).toEqual({ [name(rows[0])]: 1, [name(rows[1])]: 1 })
  })
})
