import createClient, {
  defaultPathSerializer,
  type Middleware,
  type PathSerializer,
} from 'openapi-fetch'
import { encodeKey } from './encode'
import { toApiError } from './errors'
import type { paths } from './schema'

/**
 * Turns every non-2xx into a thrown `ApiError`.
 *
 * `openapi-fetch` resolves to `{ data, error }` and leaves the choice to the
 * caller. Throwing instead means a screen never has to check two fields: an
 * awaited call either gives the body or raises, TanStack Query routes it to
 * `error` on its own, and a mutation's `onError` sees the same object a
 * `try`/`catch` would.
 *
 * The response is cloned first: the body is a stream that can be read once, and
 * a caller inspecting `response` after the throw would otherwise find it spent.
 */
const throwOnError: Middleware = {
  async onResponse({ response }) {
    if (response.ok) return response
    throw await toApiError(response.clone())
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
 * The one client the dashboard talks through.
 *
 * Same-origin and cookie-authenticated: in development Vite proxies `/api` and
 * `/d` to the API, and in production the two are served from one origin — so
 * the page's own origin is the correct base in both, and the session cookie
 * rides along without a CORS conversation.
 *
 * Spelled out rather than left relative because `Request` refuses a relative
 * URL outside a browser, and the test environment builds one for every call.
 */
export const api = createClient<paths>({
  baseUrl: window.location.origin,
  credentials: 'same-origin',
  headers: { accept: 'application/json' },
  pathSerializer,
})

api.use(throwOnError)
