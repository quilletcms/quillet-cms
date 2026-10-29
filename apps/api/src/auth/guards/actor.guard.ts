import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import { ApiKeyGuard, basicCredentials, hasBasicCredentials } from '../../keys/guards/api-key.guard'
import { SESSION_COOKIE } from '../session.cookie'
import { PersonalTokenGuard, TOKEN_PREFIX, hasTokenBearer } from './personal-token.guard'
import { NOT_SIGNED_IN, SessionGuard } from './session.guard'

/**
 * Accepts a request authenticated any of the three ways: a dashboard session
 * cookie, an API key, or a personal access token.
 *
 * Every project-scoped route sits behind this rather than behind `SessionGuard`,
 * because the same endpoints serve the dashboard and the CLI. It delegates to
 * the real guards instead of reading the cookie or the header itself — one
 * implementation of each, so a change to session handling or credential
 * verification cannot apply to only half the callers.
 */
@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    private readonly session: SessionGuard,
    private readonly apiKey: ApiKeyGuard,
    private readonly personalToken: PersonalTokenGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    // Signed, like `SessionGuard` reads it: an unsigned or edited cookie is not
    // a cookie as far as this API is concerned, and must not even count as an
    // attempt to authenticate with a session.
    const cookie: unknown = req.signedCookies?.[SESSION_COOKIE]
    const hasCookie = typeof cookie === 'string' && cookie !== ''
    // A bearer counts only when it names a token (`qt_<id>.qs_<secret>`). Any
    // other bearer is a scheme this API does not speak, and stays what it has
    // always been here: nothing presented at all.
    const hasKey = hasBasicCredentials(req) || hasTokenBearer(req)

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
    // A key and a token are both Basic credentials, and the user name says
    // which: `qt_` is a token, anything else is a key. Deciding on the prefix
    // rather than trying both keeps a wrong secret to one Argon2 verification.
    // A bearer that got this far is a token by construction — `hasTokenBearer`
    // admits nothing else — so it goes to the token guard too.
    return this.credentialGuard(req).canActivate(context)
  }

  private credentialGuard(req: Request): ApiKeyGuard | PersonalTokenGuard {
    if (hasTokenBearer(req)) return this.personalToken
    const credentials = basicCredentials(req.headers.authorization)
    return credentials?.keyId.startsWith(TOKEN_PREFIX) ? this.personalToken : this.apiKey
  }
}
