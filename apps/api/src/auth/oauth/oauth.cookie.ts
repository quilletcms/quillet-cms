import type { CookieOptions } from 'express'
import type { ProviderName } from './provider'

/** Carries the OAuth `state` (and where to land afterwards) across the round trip. */
export const OAUTH_COOKIE = 'quillet_oauth'

/** Ten minutes: long enough to read a consent screen, short enough to be nothing else. */
const MAX_AGE_MS = 10 * 60 * 1000

export type OAuthCookie = { provider: ProviderName; state: string; redirect?: string }

/**
 * `Lax` is what lets the browser send it on the top-level navigation back from
 * the provider; the path keeps it off every other request. One cookie for
 * both providers, with the provider inside it, so starting one flow supersedes
 * the other rather than leaving two cookies to disagree.
 */
function base(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/api/v1/auth' }
}

export function oauthCookieOptions(secure: boolean): CookieOptions {
  return { ...base(secure), maxAge: MAX_AGE_MS, signed: true }
}

/** Same attributes minus `maxAge` and `signed`, for `clearCookie` — see `session.cookie.ts`. */
export function expiredOAuthCookieOptions(secure: boolean): CookieOptions {
  return base(secure)
}

/** The cookie's value, or `null` for anything that is not one we wrote. */
export function parseOAuthCookie(raw: unknown): OAuthCookie | null {
  if (typeof raw !== 'string') return null
  try {
    const value = JSON.parse(raw) as Partial<OAuthCookie>
    if (
      (value.provider !== 'github' && value.provider !== 'google') ||
      typeof value.state !== 'string'
    ) {
      return null
    }
    return {
      provider: value.provider,
      state: value.state,
      redirect: typeof value.redirect === 'string' ? value.redirect : undefined,
    }
  } catch {
    return null
  }
}
