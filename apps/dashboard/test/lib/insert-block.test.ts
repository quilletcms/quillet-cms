import { describe, expect, it } from 'vitest'
import { blockFor, blockText } from '@/lib/insert-block'

const BUTTON = {
  type: 'object',
  properties: { label: { type: 'string' }, href: { type: 'string' } },
  required: ['label'],
  additionalProperties: false,
}

const CARD = {
  type: 'object',
  properties: { heading: { type: 'string' }, cta: { $ref: 'button' } },
  required: ['heading', 'cta'],
}

describe('blockFor', () => {
  it('says which component it is, before the fields', () => {
    const block = blockFor('button', BUTTON, { button: BUTTON })
    // First, so a reader meets the name before the body it belongs to.
    expect(Object.keys(block)[0]).toBe('_component')
  })

  it('seeds the required fields and no others, as a new instance is seeded', () => {
    // `seedFor`'s rule, not this module's: the smallest body the component
    // accepts. `href` is optional, so it is not written — an author adds it,
    // and a block full of empty optional fields is a body nobody chose.
    expect(blockFor('button', BUTTON, { button: BUTTON })).toEqual({
      _component: 'button',
      label: '',
    })
  })

  it('seeds a component that embeds another, both levels', () => {
    const block = blockFor('card', CARD, { card: CARD, button: BUTTON })
    expect(block).toEqual({ _component: 'card', heading: '', cta: { label: '' } })
  })

  it('seeds a required plural with the forms of the locale it is inserted in', () => {
    const COUNTER = {
      type: 'object',
      properties: {
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      },
      required: ['items'],
    }
    expect(blockFor('counter', COUNTER, { counter: COUNTER }, 'uk-UA')).toEqual({
      _component: 'counter',
      items: {
        one: '{{ count }}',
        few: '{{ count }}',
        many: '{{ count }}',
        other: '{{ count }}',
      },
    })
  })

  it('is the marker alone for a component whose body has not arrived', () => {
    expect(blockFor('button', undefined, {})).toEqual({ _component: 'button' })
  })
})

describe('blockText', () => {
  it('indents every line after the first to the cursor column', () => {
    const text = blockText('button', BUTTON, { button: BUTTON }, 4)
    expect(text).toBe('{\n      "_component": "button",\n      "label": ""\n    }')
  })

  it('seeds the block for the locale it is given', () => {
    const COUNTER = {
      type: 'object',
      properties: {
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      },
      required: ['items'],
    }
    const text = blockText('counter', COUNTER, { counter: COUNTER }, 0, 'en-US')
    expect(JSON.parse(text)).toEqual({
      _component: 'counter',
      items: { one: '{{ count }}', other: '{{ count }}' },
    })
  })

  it('writes flat JSON at column zero', () => {
    const text = blockText('button', BUTTON, { button: BUTTON }, 0)
    expect(text).toBe('{\n  "_component": "button",\n  "label": ""\n}')
  })
})
