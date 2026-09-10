import type { CookieOptions } from 'express'
import { SESSION_IDLE_TTL_SECONDS } from './session.store'

/** The cookie the dashboard's session token travels in. */
export const SESSION_COOKIE = 'quillet_session'

/**
 * `Secure` is decided by the URL the API is reached at: switching it on for a
 * dashboard served over plain http would mean the cookie never arrives at all.
 */
export function secureFor(baseUrl: string): boolean {
  return baseUrl.startsWith('https://')
}

/** `httpOnly` keeps script out of it; `lax` is what a login flow needs. */
function base(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/' }
}

/**
 * The cookie's own lifetime is the session's idle timeout, and it is re-issued
 * on every authenticated request the same way the Redis TTL is pushed forward
 * (see `SessionGuard`). Without a `maxAge` the browser would drop the cookie
 * when the window closed, and the store's 30-day absolute and 7-day idle
 * expiries — the ones the security model is written against — would never be
 * reachable.
 */
export function sessionCookieOptions(secure: boolean): CookieOptions {
  return { ...base(secure), maxAge: SESSION_IDLE_TTL_SECONDS * 1000, signed: true }
}

/**
 * The same attributes minus `maxAge` and `signed`, for `clearCookie`: Express
 * turns a `maxAge` into a future `Expires`, which would hand the browser a live
 * cookie again instead of removing it, and there is nothing to sign — the value
 * being written is the empty string. What has to match is what the browser
 * matches on, which is the name, the path and the domain.
 */
export function expiredSessionCookieOptions(secure: boolean): CookieOptions {
  return base(secure)
}
