import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import { INVALID_KEY, basicCredentials } from '../../keys/guards/api-key.guard'
import type { Actor } from '../actor'
import { PersonalTokensService } from '../personal-tokens/personal-tokens.service'

/**
 * The prefix that tells a personal access token from an API key in a Basic
 * header, before anything is looked up (design §4.2).
 *
 * Routing on the prefix rather than trying one collection and then the other is
 * what keeps a miss to a single lookup and a single Argon2 verification: a
 * caller who could make the API check both tables would get two hashes' worth
 * of work for one request.
 */
export const TOKEN_PREFIX = 'qt_'

/**
 * Turns `Authorization: Basic base64(tokenId:secret)` into `req.actor` — as the
 * person who minted the token.
 *
 * The actor it sets is a `user` actor, which is the whole design: every role
 * check, every membership lookup and `SCOPE_MIN_ROLE` read `kind` and `userId`
 * and cannot tell a token from a browser, so a token is the person everywhere
 * a session would be, with no route touched. `via` records the difference for
 * the one rule that needs it — a token may not manage tokens.
 *
 * Every failure is the same `INVALID_KEY` an API key gets, deliberately: the
 * message is not changed to say "token", because a `qt_` prefix is already what
 * the caller typed, and one sentence for every credential failure is the
 * posture `INVALID_KEY` documents.
 */
@Injectable()
export class PersonalTokenGuard implements CanActivate {
  constructor(private readonly tokens: PersonalTokensService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const credentials = basicCredentials(req.headers.authorization)
    if (!credentials) throw new UnauthorizedException(INVALID_KEY)

    const token = await this.tokens.verify(credentials.keyId, credentials.secret)
    if (!token) throw new UnauthorizedException(INVALID_KEY)

    const actor: Actor = {
      kind: 'user',
      userId: token.userId.toString(),
      via: 'token',
      tokenId: token.tokenId,
    }
    req.actor = actor
    return true
  }
}
