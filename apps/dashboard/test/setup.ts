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
// on every navigation, and a test run has to be readable.
window.scrollTo = () => {}

afterEach(() => {
  server.resetHandlers()
  // The handlers answer from one mutable world, so a test that published a
  // document or removed a member has to hand the next one an untouched copy.
  resetFixtures()
  cleanup()
})
afterAll(() => server.close())
