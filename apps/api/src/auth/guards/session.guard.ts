import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { ConfigService } from '../../config/config.module'
import type { Actor } from '../actor'
import { SESSION_COOKIE, secureFor, sessionCookieOptions } from '../session.cookie'
import { SessionStore } from '../session.store'

/** One message for every way a request can fail to be signed in. */
export const NOT_SIGNED_IN = 'Sign in to continue.'

/**
 * Turns the session cookie into `req.actor`. Every route that needs a signed-in
 * person sits behind this, so no handler ever reads the cookie itself.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionStore,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    // `signedCookies`, never `cookies`: `cookie-parser` puts a cookie there
    // only once its signature has verified against `SESSION_SECRET`. A cookie
    // whose value was edited lands as `false`, and one presented without a
    // signature at all never leaves `cookies` — so both fail the check below
    // and are answered exactly as a request carrying no cookie is.
    const token: unknown = req.signedCookies?.[SESSION_COOKIE]
    if (typeof token !== 'string' || !token) throw new UnauthorizedException(NOT_SIGNED_IN)

    const userId = await this.sessions.resolve(token)
    if (!userId) throw new UnauthorizedException(NOT_SIGNED_IN)

    // `resolve` just pushed the store's idle expiry forward; the cookie has to
    // move with it, or the browser would forget a session Redis still holds.
    const res = context.switchToHttp().getResponse<Response>()
    const secure = secureFor(this.config.get().baseUrl)
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(secure))

    const actor: Actor = { kind: 'user', userId, via: 'session' }
    req.actor = actor
    return true
  }
}
