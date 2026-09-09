import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Actor } from '../actor'
import { SESSION_COOKIE, SessionStore } from '../session.store'

/** One message for every way a request can fail to be signed in. */
export const NOT_SIGNED_IN = 'Sign in to continue.'

/**
 * Turns the session cookie into `req.actor`. Every route that needs a signed-in
 * person sits behind this, so no handler ever reads the cookie itself.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly sessions: SessionStore) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const token: unknown = req.cookies?.[SESSION_COOKIE]
    if (typeof token !== 'string' || !token) throw new UnauthorizedException(NOT_SIGNED_IN)

    const userId = await this.sessions.resolve(token)
    if (!userId) throw new UnauthorizedException(NOT_SIGNED_IN)

    const actor: Actor = { kind: 'user', userId }
    req.actor = actor
    return true
  }
}
