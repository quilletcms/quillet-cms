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
 */
export function safeRedirect(target: string | undefined): string {
  if (!target || !target.startsWith('/')) return '/'
  if (target.startsWith('//') || target.startsWith('/\\')) return '/'
  return target
}
