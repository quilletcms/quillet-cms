import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { server } from './msw/server'
import { resetFixtures } from './msw/state'

// At the top level rather than in `beforeAll`: interception works by replacing
// `globalThis.fetch`, and a module that reads that binding once — `openapi-fetch`
// captures it when the client is built — would keep the unpatched one. Setup
// files finish before the test module is imported, so patching here is the only
// place that is guaranteed to be early enough.
server.listen({ onUnhandledRequest: 'error' })

// jsdom has no layout, so `window.scrollTo` is not a no-op there — it is a
// "Not implemented" error printed straight to the console. The router calls it
// on every navigation, and a test run has to be readable. Defined as a plain
// writable, configurable property, so a test about scrolling can `vi.spyOn`
// it and `restoreAllMocks` can put this back.
Object.defineProperty(window, 'scrollTo', {
  value: () => {},
  writable: true,
  configurable: true,
})

// Radix's primitives are written for a browser, and jsdom is not one: it has no
// pointer capture, no layout and no `ResizeObserver`. A `Select` trigger that
// cannot capture a pointer never opens, so a dropdown would be untestable
// without these — they stand in for browser plumbing, not for behaviour.
Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => {}
Element.prototype.releasePointerCapture = () => {}
Element.prototype.scrollIntoView = () => {}
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// CodeMirror measures the text it drew before it can place a cursor or a
// selection, and jsdom implements `Range` without `getClientRects` — so a
// measure pass throws rather than returning nothing. An empty list is the
// honest answer for a document with no layout, and it is what the rest of
// CodeMirror already handles: it simply draws no selection.
Range.prototype.getClientRects = () =>
  ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as never

// jsdom has no media queries either — `window.matchMedia` is simply absent — so
// a component that asks how wide the window is crashes instead of getting an
// answer. "No" is the honest default for a viewport with no size: it is the
// wide case, which is every layout's starting point. A test about a narrow
// window replaces this for its own length.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList

// jsdom has no `reportError` either, and every browser does: it is how a
// failure that must not become a rejection — a throw out of a form's
// `onSuccess`, after the save already landed — still reaches the console and
// `window.onerror`. Thrown on a fresh tick here, so a report nothing was
// listening for fails the run rather than vanishing. A test about the report
// itself spies on this.
if (typeof globalThis.reportError !== 'function') {
  Object.defineProperty(globalThis, 'reportError', {
    value: (error: unknown) => {
      setTimeout(() => {
        throw error
      })
    },
    writable: true,
    configurable: true,
  })
}

// The editors are lazy chunks (`document-body.tsx`), and so are the schema
// validator and the meta-schema. On a cold run the first test to mount one
// pays for the import — the transform of CodeMirror, the validator and their
// dependencies — inside its own timeout, which is what made ten timing-shaped
// tests fail on a first run and pass on a second. Imported once here, before
// any test in the file runs, so a test measures the dashboard and not the
// module graph. The rejections are swallowed on purpose: a chunk that fails to
// load is a failure the test that needs it will report, in its own terms.
await Promise.all(
  [
    import('@/components/editor/json-editor'),
    import('@/components/editor/markdown-editor'),
    import('@/lib/schema-validate'),
    import('@/lib/meta-schema'),
  ].map((chunk) => chunk.catch(() => undefined)),
)

afterEach(() => {
  server.resetHandlers()
  // The editor remembers which view each document was last opened in, and a
  // choice left behind by one test would decide what the next one is looking at.
  window.localStorage.clear()
  // The handlers answer from one mutable world, so a test that published a
  // document or removed a member has to hand the next one an untouched copy.
  resetFixtures()
  cleanup()
})
afterAll(() => server.close())
