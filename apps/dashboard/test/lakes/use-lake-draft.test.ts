import { describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import { useLakeDraft } from '@/components/lakes/use-lake-draft'
import { copy } from '@/lib/copy'
import { MAX_LAKE_FIELDS } from '@/lib/lakes'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderHookWithProviders } from '../render'

const CHECKOUT = fx.documentView({
  key: '_lakes/checkout-errors',
  title: 'Checkout errors',
  content: {
    done: { $ref: 'common/done' },
    cardDeclined: { $ref: 'errors/card-declined' },
    retry: { $ref: 'errors/retry' },
  },
})

const draftOf = (doc = CHECKOUT) =>
  renderHookWithProviders(() => useLakeDraft('acme', 'main', doc)).result

describe('useLakeDraft', () => {
  it('is clean when the fields are back to where they started', () => {
    const draft = draftOf()
    const id = draft.current.fields[1].id
    expect(draft.current.dirty).toBe(false)

    act(() => draft.current.rename(id, 'declined'))
    expect(draft.current.dirty).toBe(true)

    act(() => draft.current.rename(id, 'cardDeclined'))
    expect(draft.current.dirty).toBe(false)
  })

  it('keeps a row’s identity across a rename', () => {
    const draft = draftOf()
    const before = draft.current.fields.map((field) => field.id)

    act(() => draft.current.rename(before[1], 'declined'))

    expect(draft.current.fields.map((field) => field.id)).toEqual(before)
    expect(draft.current.fields.map((field) => field.name)).toEqual(['done', 'declined', 'retry'])
    expect(draft.current.fields[1].key).toBe('errors/card-declined')
  })

  it('judges each row as a path among the others, and keeps them in stored order', () => {
    const draft = draftOf()
    const [done, declined] = draft.current.fields.map((field) => field.id)

    act(() => draft.current.rename(declined, 'errors.card-declined'))
    expect(draft.current.problems.size).toBe(0)

    act(() => draft.current.rename(done, 'errors'))
    expect(draft.current.problems.get(done)).toBe(copy.lakes.pathHasCopies('errors.card-declined'))
    expect(draft.current.problems.get(declined)).toBe(copy.lakes.pathInsideCopy('errors'))
    expect(draft.current.fields.map((field) => field.name)).toEqual([
      'errors',
      'errors.card-declined',
      'retry',
    ])
    expect(JSON.parse(draft.current.serialized)).toEqual({
      errors: { $ref: 'common/done' },
      'errors.card-declined': { $ref: 'errors/card-declined' },
      retry: { $ref: 'errors/retry' },
    })
  })

  it('is not full one field short of 10 000', () => {
    const content = Object.fromEntries(
      Array.from({ length: MAX_LAKE_FIELDS - 1 }, (_, n) => [`f${n}`, { $ref: `copies/c${n}` }]),
    )
    const draft = draftOf(fx.documentView({ key: '_lakes/big', content }))

    expect(draft.current.fields).toHaveLength(9_999)
    expect(draft.current.full).toBe(false)
    // An add past the cap keeps what fits and no more.
    act(() =>
      draft.current.add([
        { name: 'one', key: 'copies/one' },
        { name: 'two', key: 'copies/two' },
      ]),
    )
    expect(draft.current.fields).toHaveLength(10_000)
    expect(draft.current.fields.at(-1)?.name).toBe('one')
    expect(draft.current.full).toBe(true)
  })

  it('is full at 10 000 fields', () => {
    const content = Object.fromEntries(
      Array.from({ length: MAX_LAKE_FIELDS }, (_, n) => [`f${n}`, { $ref: `copies/c${n}` }]),
    )
    const draft = draftOf(fx.documentView({ key: '_lakes/big', content }))

    expect(MAX_LAKE_FIELDS).toBe(10_000)
    expect(draft.current.fields).toHaveLength(MAX_LAKE_FIELDS)
    expect(draft.current.full).toBe(true)
  })

  describe('a newer version underneath', () => {
    /** The hook over a document the test can replace, as a refetch would. */
    function watched() {
      let doc = CHECKOUT
      const rendered = renderHookWithProviders(() => useLakeDraft('acme', 'main', doc))
      return {
        draft: rendered.result,
        arrive(next: typeof CHECKOUT) {
          doc = next
          rendered.rerender()
        },
      }
    }

    const THEIRS = {
      ...CHECKOUT,
      version: 2,
      content: { done: { $ref: 'common/done' }, back: { $ref: 'errors/back' } },
      contentHash: 'theirs',
    }

    it('is followed by a draft with no edits', () => {
      const { draft, arrive } = watched()

      arrive(THEIRS)

      expect(draft.current.fields.map(({ name, key }) => ({ name, key }))).toEqual([
        { name: 'done', key: 'common/done' },
        { name: 'back', key: 'errors/back' },
      ])
      expect(draft.current.dirty).toBe(false)
      expect(draft.current.conflict).toBe(false)
    })

    it('never replaces unsaved edits', () => {
      const { draft, arrive } = watched()
      act(() => draft.current.rename(draft.current.fields[1].id, 'declined'))

      arrive(THEIRS)

      expect(draft.current.fields.map((field) => field.name)).toEqual(['done', 'declined', 'retry'])
      expect(draft.current.dirty).toBe(true)
    })

    it('keeps its own save while the document is still being read again', async () => {
      state.documents.set(documentId(CHECKOUT.key, CHECKOUT.locale), CHECKOUT)
      const { draft, arrive } = watched()
      act(() => draft.current.rename(draft.current.fields[1].id, 'declined'))

      await act(() => draft.current.save())
      // The version the save replaced, still: the refetch has not answered.
      arrive(CHECKOUT)

      expect(draft.current.fields.map((field) => field.name)).toEqual(['done', 'declined', 'retry'])
      expect(draft.current.dirty).toBe(false)
    })

    it('loses nothing when only the title changed', () => {
      const { draft, arrive } = watched()
      const before = draft.current.fields

      arrive({ ...CHECKOUT, title: 'Payment errors' })

      expect(draft.current.fields).toBe(before)
      expect(draft.current.dirty).toBe(false)
    })
  })
})
