import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import { INVALID_KEY, basicCredentials, type Credentials } from '../../keys/guards/api-key.guard'
import type { Scope } from '../../keys/scopes'
import type { Actor } from '../actor'
import { PersonalTokensService } from '../personal-tokens/personal-tokens.service'
import type { PersonalTokenDocument } from '../personal-tokens/schemas/personal-token.schema'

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
 * The one string an OAuth client holds for a token: `qt_<id>.qs_<secret>`.
 *
 * A dot rather than Basic's colon because RFC 6750's `token68` grammar has no
 * room for a colon (design §5.4), and a dot is safe to split on because a token
 * id never contains one — `base64url` has no dot in its alphabet. Exported so
 * the token endpoint and the tests spell it the one way the guard reads it.
 */
export function bearerOf(tokenId: string, secret: string): string {
  return `${tokenId}.${secret}`
}

/**
 * `qt_<id>.qs_<secret>` out of a Bearer header, or `null` if it is not one.
 *
 * Split at the *first* dot, for the reason `basicCredentials` splits at the
 * first colon: the id can never contain one and the secret is whatever is left,
 * so a secret that somehow held a dot is passed on whole rather than cut short.
 * The scheme is case-insensitive, as RFC 7235 says every scheme is.
 *
 * Only a bearer that *names a token* is credentials here. Anything else after
 * `Bearer` — an API key's secret pasted into the wrong header, a JWT from some
 * other system — is `null`, which keeps it what it has always been to this API:
 * nothing presented at all, answered as a caller with no session. Answering it
 * `INVALID_KEY` instead would tell a stranger which strings this API reads.
 */
export function bearerTokenCredentials(header: string | undefined): Credentials | null {
  if (typeof header !== 'string' || !header.toLowerCase().startsWith('bearer ')) return null
  const value = header.slice('bearer '.length).trim()
  const separator = value.indexOf('.')
  if (separator < 1 || separator === value.length - 1) return null
  const keyId = value.slice(0, separator)
  if (!keyId.startsWith(TOKEN_PREFIX)) return null
  return { keyId, secret: value.slice(separator + 1) }
}

/**
 * Whether the caller presented a token as a bearer — the bearer counterpart of
 * `hasBasicCredentials`, for `ActorGuard` to tell an attempt from an absence.
 */
export function hasTokenBearer(req: Request): boolean {
  return bearerTokenCredentials(req.headers.authorization) !== null
}

/**
 * Turns `Authorization: Basic base64(tokenId:secret)`, or the same pair as
 * `Authorization: Bearer tokenId.secret`, into `req.actor` — as the person who
 * minted the token. The two spellings are one credential: which header carried
 * it changes nothing about what it is allowed to do.
 *
 * The actor it sets is a `user` actor, which is the whole design: every role
 * check, every membership lookup and `SCOPE_MIN_ROLE` read `kind` and `userId`
 * and cannot tell a token from a browser, so a token is the person everywhere
 * a session would be, with no route touched. `via` records the difference for
 * the one rule that needs it — a token may not manage tokens. A token minted
 * with scopes carries them too, and is then held to them (`authoriseActor`).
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
    const header = req.headers.authorization
    const credentials = basicCredentials(header) ?? bearerTokenCredentials(header)
    if (!credentials) throw new UnauthorizedException(INVALID_KEY)

    const token = await this.tokens.verify(credentials.keyId, credentials.secret)
    if (!token) throw new UnauthorizedException(INVALID_KEY)

    req.actor = tokenActor(token)
    return true
  }
}

/**
 * The actor a verified personal token makes: the person who minted it, with
 * the token's scopes when it has any.
 *
 * Shared by `PersonalTokenGuard` and the MCP endpoint's guard, which take the
 * credential from different headers but must arrive at the same actor — a
 * token that was the person, scoped, on `/api/v1` and something else on `/mcp`
 * would be two authorisation models for one credential.
 */
export function tokenActor(token: PersonalTokenDocument): Actor {
  return {
    kind: 'user',
    userId: token.userId.toString(),
    via: 'token',
    tokenId: token.tokenId,
    // Only a list makes a scoped token; `null` is the person, unrestricted,
    // which every token minted before scopes existed reads as (design §5.6).
    // Left off when null, so an unscoped token's actor is exactly the one it
    // was before scopes existed.
    ...(token.scopes ? { scopes: token.scopes as Scope[] } : {}),
  }
}
