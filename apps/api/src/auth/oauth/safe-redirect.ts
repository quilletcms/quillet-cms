/**
 * The path to send somebody to after signing in, or `/` when the one on offer
 * cannot be trusted.
 *
 * The guard puts the location it interrupted into `?redirect=`, which makes it
 * a value anybody can write: a link to `/login?redirect=https://evil.example`
 * would otherwise turn our own sign-in page into somebody else's landing page,
 * with our domain in the address bar right up to the moment it leaves.
 *
 * So only a same-document path is accepted. `//host` is rejected alongside the
 * spelled-out URLs because a protocol-relative reference is an absolute one
 * with the scheme left to the browser, and `/\host` because browsers normalise
 * the backslash to a slash and read it the same way.
 *
 * Tabs, newlines and carriage returns are removed before any of that, because
 * the URL parser removes them too: `/\t/evil.example` is four characters of
 * disguise around `//evil.example`, and checking the string as typed would
 * clear it while the browser goes somewhere else.
 *
 * Ported from the dashboard, because the callback route lands the browser
 * somewhere and the value came off a query string anybody can write.
 */
export function safeRedirect(target: string | undefined): string {
  const path = target?.replace(/[\t\n\r]/g, '')
  if (!path || !path.startsWith('/')) return '/'
  if (path.startsWith('//') || path.startsWith('/\\')) return '/'
  return path
}
