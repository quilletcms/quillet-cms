import createClient, {
  defaultPathSerializer,
  type Middleware,
  type PathSerializer,
} from 'openapi-fetch'
import { encodeKey } from './encode'
import { toApiError } from './errors'
import type { paths } from './schema'

/**
 * The three paths whose 401 is somebody else's job.
 *
 * A failed sign-in and a failed sign-up answer 401/422 to a form that is
 * already showing the message, on a page that is already the sign-in page.
 * `auth/me` is excluded for a different reason: the route guard calls it and
 * redirects with the location it was interrupted at, and a second redirect
 * racing it from here would arrive with the location the person is *leaving* —
 * the guard's answer is the right one, so this stays out of its way.
 */
const SELF_HANDLED_401 = new Set(['/api/v1/auth/login', '/api/v1/auth/register', '/api/v1/auth/me'])

let onUnauthorized: (() => void) | null = null

/**
 * Registers what should happen when the session turns out to be gone.
 *
 * A 401 can arrive at any moment — a session revoked from another device, an
 * idle timeout — and it arrives at whichever query happened to be in flight.
 * Without a single place to answer it, every screen would have to recognise
 * "signed out" in its own error state, and the ones that forgot would show a
 * "something went wrong" panel to somebody whose real problem is that they need
 * to sign in again. The root layout registers the handler; `null` clears it.
 */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler
}

/**
 * Turns every non-2xx into a thrown `ApiError`, and reports a 401 that nobody
 * else is expecting.
 *
 * `openapi-fetch` resolves to `{ data, error }` and leaves the choice to the
 * caller. Throwing instead means a screen never has to check two fields: an
 * awaited call either gives the body or raises, TanStack Query routes it to
 * `error` on its own, and a mutation's `onError` sees the same object a
 * `try`/`catch` would.
 *
 * The 401 is reported *and* thrown: the handler moves the person to the sign-in
 * page, while the caller still sees the failure it asked about, so a mutation
 * does not sit there believing it succeeded.
 *
 * The response is cloned first: the body is a stream that can be read once, and
 * a caller inspecting `response` after the throw would otherwise find it spent.
 */
const throwOnError: Middleware = {
  async onResponse({ response, schemaPath }) {
    if (response.ok) return response
    const error = await toApiError(response.clone())
    if (error.status === 401 && !SELF_HANDLED_401.has(schemaPath)) onUnauthorized?.()
    throw error
  },
}

/**
 * Substitutes path parameters, treating `{key}` as the path it is.
 *
 * The default serializer runs every value through `encodeURIComponent`, which
 * is right for a slug or an environment key and wrong for a document key: it
 * would send `docs/intro` as `docs%2Fintro`, which is a different URL and a
 * 404. `{key}` is therefore substituted here — escaped segment by segment, so
 * nothing inside a segment can change the shape of the URL — and every other
 * parameter is handed to the default, which is still the authority on
 * everything else the spec allows.
 *
 * `{key}` first, deliberately: `encodeKey` can never emit a brace, so no value
 * it produces can be mistaken for a placeholder by the pass that follows.
 */
const pathSerializer: PathSerializer = (pathname, params) => {
  const { key, ...rest } = params
  const withKey = typeof key === 'string' ? pathname.replace('{key}', encodeKey(key)) : pathname
  return defaultPathSerializer(withKey, rest)
}

/**
 * Where the API is, as far as this page is concerned.
 *
 * Same-origin and cookie-authenticated: in development Vite proxies `/api` and
 * `/d` to the API, and in production the two are served from one origin — so
 * the page's own origin is the correct base in both, and the session cookie
 * rides along without a CORS conversation.
 *
 * Exported because it is also the origin an origin-less asset path belongs to
 * (`lib/asset-path.ts`), and "where the API is" must have one answer.
 */
export const API_ORIGIN = window.location.origin

/**
 * The one client the dashboard talks through.
 *
 * The base is spelled out rather than left relative because `Request` refuses a
 * relative URL outside a browser, and the test environment builds one for every
 * call.
 */
export const api = createClient<paths>({
  baseUrl: API_ORIGIN,
  credentials: 'same-origin',
  headers: { accept: 'application/json' },
  pathSerializer,
})

api.use(throwOnError)
