import { describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import { useLakeDraft } from '@/components/lakes/use-lake-draft'
import { MAX_LAKE_FIELDS } from '@/lib/lakes'
import { fx } from '../msw/fixtures'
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

  it('is full at 1000 fields', () => {
    const content = Object.fromEntries(
      Array.from({ length: MAX_LAKE_FIELDS }, (_, n) => [`f${n}`, { $ref: `copies/c${n}` }]),
    )
    const draft = draftOf(fx.documentView({ key: '_lakes/big', content }))

    expect(draft.current.fields).toHaveLength(MAX_LAKE_FIELDS)
    expect(draft.current.full).toBe(true)
  })
})
