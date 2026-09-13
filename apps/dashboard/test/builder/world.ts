import { act } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'

/**
 * What the builder's tests arrange, and the two ways they reach the editor.
 *
 * The seeded `_schemas/hero` is two plain strings (`fixtures.ts`), which is the
 * right fixture for the form view and a poor one for a builder: nothing in it
 * is media, nothing embeds anything, and nothing is shared across locales. So
 * the tests that need a component with one of each *give* `hero` a body, rather
 * than repointing the fixture — about forty existing tests rest on the shape it
 * has, and the double derives the listing (`title`, `fields`, `embeds`) from
 * whatever body the document holds, so a body written here is a library row
 * that agrees with it.
 */

/** Where a component is built. */
export const builderPath = (name: string) => `/p/${fx.project.slug}/components/${name}`

/** The environment the seeded world lives in. */
export const ENV = fx.environments[0].key

/**
 * A component with one field of each kind the collapsed row has to describe:
 * a required text, a media field, an embedded component and a field that is
 * not translated.
 */
export const HERO = {
  type: 'object',
  title: 'Hero',
  properties: {
    headline: { type: 'string' },
    image: { type: 'object', 'x-quillet': { widget: 'image' } },
    cta: { $ref: 'cta' },
    sku: { type: 'string', 'x-quillet': { translatable: false } },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'image', 'cta', 'sku'] },
}

/** Gives `_schemas/<name>` a body, before anything reads it. */
export function give(name: string, content: unknown): void {
  state.documents.get(`_schemas/${name}@en-US`)!.content = content
}

/** A component at a bound: `count` plain text fields, named `f1`… */
export function manyFields(count: number): Record<string, unknown> {
  const names = Array.from({ length: count }, (_, index) => `f${index + 1}`)
  return {
    type: 'object',
    title: 'Wide',
    properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
    additionalProperties: false,
    'x-quillet': { order: names },
  }
}

/**
 * Replaces the editor's text the way `test/routes/document.test.tsx` does:
 * CodeMirror listens for DOM mutations jsdom never makes, so the change goes in
 * through the view it would have produced.
 */
export function retype(text: string): void {
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

/**
 * A stand-in for `DataTransfer`, which jsdom does not implement at all.
 *
 * The half of the contract a drag reads: `setData` on the way out, `types`
 * during the drag — the one moment a real browser seals `getData` — and
 * `getData` on the drop. Written here rather than mocked per test so every
 * drag test is driving the same object the code is written against.
 */
export function dataTransfer(): DataTransfer {
  const held = new Map<string, string>()
  return {
    setData: (type: string, value: string) => held.set(type.toLowerCase(), value),
    getData: (type: string) => held.get(type.toLowerCase()) ?? '',
    get types() {
      return [...held.keys()]
    },
    effectAllowed: 'move',
    dropEffect: 'move',
  } as unknown as DataTransfer
}
