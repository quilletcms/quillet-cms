import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import { ApiKeyGuard, hasBasicCredentials } from '../../keys/guards/api-key.guard'
import { SESSION_COOKIE } from '../session.cookie'
import { NOT_SIGNED_IN, SessionGuard } from './session.guard'

/**
 * Accepts a request authenticated *either* way: a dashboard session cookie or
 * an API key.
 *
 * Every project-scoped route sits behind this rather than behind `SessionGuard`,
 * because the same endpoints serve the dashboard and the CLI. It delegates to
 * the two real guards instead of reading the cookie or the header itself — one
 * implementation of each, so a change to session handling or key verification
 * cannot apply to only half the callers.
 */
@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    private readonly session: SessionGuard,
    private readonly apiKey: ApiKeyGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    // Signed, like `SessionGuard` reads it: an unsigned or edited cookie is not
    // a cookie as far as this API is concerned, and must not even count as an
    // attempt to authenticate with a session.
    const cookie: unknown = req.signedCookies?.[SESSION_COOKIE]
    const hasCookie = typeof cookie === 'string' && cookie !== ''
    const hasKey = hasBasicCredentials(req)

    // Nothing was presented at all. The session message, because a browser is
    // the only caller that arrives without meaning to authenticate.
    if (!hasCookie && !hasKey) throw new UnauthorizedException(NOT_SIGNED_IN)

    if (hasCookie) {
      try {
        return await this.session.canActivate(context)
      } catch (err) {
        // A stale cookie left over in a client that is also sending a key must
        // not sink the request: either credential authenticating is enough.
        if (!hasKey) throw err
      }
    }
    return this.apiKey.canActivate(context)
  }
}
