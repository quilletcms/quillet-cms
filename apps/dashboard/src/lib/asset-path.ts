import { defaultUrlTransform } from 'react-markdown'
import { API_ORIGIN } from '@/api/client'

/**
 * The route this deployment serves asset bytes under, as the API writes it
 * (`AssetUrls.pathOf`).
 *
 * The prefix alone, because that is the whole of the test: anything under it is
 * a picture of this CMS's, whichever project and whichever file.
 */
const DELIVERY = '/d/v1/'

/**
 * How a Markdown body names one of this project's pictures (design §3.2).
 *
 * An origin and not a path was the old answer, and it tied a body to the host
 * that happened to be serving the CMS the day somebody pressed **Image**: move
 * the deployment, or restore a backup somewhere else, and every picture in
 * every Markdown document points at the old address — broken on the page, and
 * invisible to "Used by" and to the delete guard, which recognise this
 * deployment's URLs and not yesterday's.
 *
 * A path has no such opinion. The API matches it (`assetUrlMatcher`), so the
 * reference is still recorded; a site resolves it against wherever it reaches
 * the CMS.
 */
export function assetPath(projectSlug: string, id: string): string {
  return `${DELIVERY}${projectSlug}/assets/${id}`
}

/**
 * The same path as something a browser can fetch.
 *
 * What is *stored* stays relative — this is only what is handed to an `<img>`.
 * A relative URL resolves against the document it is written in, and the
 * document here is the dashboard: same origin as the API today, but the page
 * drawing it may be a portal into an `about:blank` frame, and the dashboard may
 * one day be served from somewhere else. Saying which origin it belongs to
 * costs nothing and removes the assumption.
 *
 * Anything else is passed through untouched. An absolute URL — a body written
 * before this rule, or a picture on another site — is somebody else's address
 * and nothing here is entitled to an opinion about it.
 */
export function resolveAssetPath(src: string): string {
  return src.startsWith(DELIVERY) ? `${API_ORIGIN}${src}` : src
}

/**
 * The inverse, for a `src` read back out of the DOM.
 *
 * TipTap renders the absolute form and parses whatever the browser hands back —
 * a picture copied and pasted within the editor makes that round trip — so
 * without this the node would quietly become absolute again, and the body saved
 * with it. Only this deployment's own origin is stripped: a real URL on another
 * host is a real URL.
 */
export function relativeAssetPath(src: string): string {
  const path = src.startsWith(API_ORIGIN) ? src.slice(API_ORIGIN.length) : src
  return path.startsWith(DELIVERY) ? path : src
}

/**
 * `react-markdown`'s own URL sanitising, then the resolution above.
 *
 * In that order: the default is the gate — it is what refuses a `javascript:`
 * destination — and this runs after it on what it let through. Named at module
 * scope rather than written inline at each preview, because a new function per
 * render is a new prop per render.
 */
export function assetUrlTransform(url: string): string {
  return resolveAssetPath(defaultUrlTransform(url))
}
