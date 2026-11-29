import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach } from 'vitest'
import { cleanup, configure } from '@testing-library/react'
import { server } from './msw/server'
import { resetFixtures } from './msw/state'

// Three seconds for every `findBy…` and `waitFor`, not Testing Library's one.
// The first render in a test process compiles React, the router, CodeMirror
// and the schema form on the way, and on a loaded machine that took 1.2–1.9 s
// (0.4–0.8 s for the renders after it); a body set over a just-typed editor
// lands only after CodeMirror's 200-tick hold, up to 0.5 s under load. A wait
// returns as soon as it is satisfied, so the room costs a passing run nothing.
configure({ asyncUtilTimeout: 3000 })

// A multipart upload needs one realm, and this environment has two.
//
// `Request`, `fetch` and msw's interceptors are all undici here, while `File`,
// `Blob` and `FormData` come from jsdom — and undici knows a `File` by a brand
// rather than by its shape, so a jsdom one is at best a nameless `Blob` to it.
// vitest bridges the two by copying a jsdom `FormData` into a Node one, but a
// `File` crosses it as a `Blob`: the bytes survive and *the filename does not*,
// which is the one part of an upload the API reads a name out of.
//
// So `File` and `FormData` are taken from Node, which is what the request
// machinery already speaks — and `Blob` is deliberately left as jsdom's. That
// is what walks the dashboard past the bridge rather than into it: the bridge
// converts a value only when it is `instanceof Blob`, a Node `File` extends
// Node's `Blob` and not jsdom's, so every part is copied across untouched and
// arrives with its name and its bytes.
//
// `FormData` has no `node:` module to import it from, so it is read off what
// an urlencoded `Response` parses into — the same constructor, reached through
// the standard rather than through a transitive dependency.
const { File: NodeFile } = await import('node:buffer')
const NodeFormData = (
  await new Response('a=1', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  }).formData()
).constructor
Object.assign(globalThis as unknown as Record<string, unknown>, {
  File: NodeFile,
  FormData: NodeFormData,
})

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

// And its single rectangle, for the same reason and one step further along:
// ProseMirror asks a range for its rectangles, gets the empty list above, and
// falls back to `getBoundingClientRect` — which jsdom implements on an element
// and not on a range, so scrolling a selection into view throws out of a
// handler nobody can catch. A zero rectangle is what a page with no layout
// honestly has.
Range.prototype.getBoundingClientRect = () =>
  ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  }) as DOMRect

// ProseMirror asks the document what is under a point whenever it has to turn
// a click into a position in the text, and jsdom has no such method at all —
// not an empty answer, an absent function, which is an uncaught TypeError out
// of an event handler. `null` is the honest answer for a page with no layout,
// and it is the one ProseMirror already handles: it falls back to reading the
// DOM selection.
document.elementFromPoint = () => null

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
    import('@/components/editor/markdown-visual'),
    import('@/components/schema-form/tiptap-surface'),
    import('@/components/schema-form/code-surface'),
    import('@/lib/schema-validate'),
    import('@/lib/meta-schema'),
  ].map((chunk) => chunk.catch(() => undefined)),
)

afterEach(() => {
  server.resetHandlers()
  // The editor remembers which view each document was last opened in, and a
  // choice left behind by one test would decide what the next one is looking at.
  window.localStorage.clear()
  // And the content index remembers the address it was last left at, which is
  // what the editor's "Back to list" reads: a list one test visited must not
  // put a back link on the next test's editor.
  window.sessionStorage.clear()
  // The handlers answer from one mutable world, so a test that published a
  // document or removed a member has to hand the next one an untouched copy.
  resetFixtures()
  cleanup()
})
afterAll(() => server.close())
