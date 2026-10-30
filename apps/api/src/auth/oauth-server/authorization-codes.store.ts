import { Inject, Injectable } from '@nestjs/common'
import type Redis from 'ioredis'
import { createHash, randomBytes } from 'node:crypto'
import { REDIS } from '../../db/redis.module'
import type { Scope } from '../../keys/scopes'
import type { TokenLifetime } from '../personal-tokens/personal-tokens.service'

/** How long an authorization code may wait to be redeemed: two minutes (design §10). */
export const AUTHORIZATION_CODE_TTL_SECONDS = 120

/**
 * Everything an approval decided, bound to the code that carries it (§5.3).
 *
 * The token endpoint takes none of this from the request: it checks the
 * request *against* it — the client, the redirect URI, the PKCE challenge —
 * and mints from it — the person, the scopes they left ticked, the lifetime
 * they chose. So nothing a client sends at the token endpoint can widen what
 * the person approved.
 */
export type AuthorizationGrant = {
  clientId: string
  redirectUri: string
  codeChallenge: string
  userId: string
  scopes: Scope[]
  lifetime: TokenLifetime | null
  resource: string | null
}

/**
 * Authorization codes, in Redis, for the two minutes between an approval and
 * the client redeeming it.
 *
 * Redis rather than Mongo because a code is the shortest-lived thing this API
 * issues and wants exactly what Redis gives: an expiry nobody has to sweep,
 * and an atomic read-and-delete, which is what makes a code single-use across
 * every pod at once.
 */
@Injectable()
export class AuthorizationCodesStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /**
   * Stores `grant` and answers the code that redeems it: 32 random bytes,
   * base64url — 256 bits, so a code cannot be guessed inside its two minutes.
   */
  async issue(grant: AuthorizationGrant): Promise<string> {
    const code = randomBytes(32).toString('base64url')
    await this.redis.set(keyOf(code), JSON.stringify(grant), 'EX', AUTHORIZATION_CODE_TTL_SECONDS)
    return code
  }

  /**
   * The grant behind `code`, removed in the same step, or `null` for a code
   * that is unknown, expired or already redeemed.
   *
   * One `GETDEL`: two requests racing with the same code cannot both read it,
   * because the read *is* the delete. And it is spent whatever happens next —
   * a request that presents a stolen code with the wrong verifier burns it, so
   * the code cannot be tried again with a better guess.
   */
  async consume(code: string): Promise<AuthorizationGrant | null> {
    const stored = await this.redis.getdel(keyOf(code))
    if (stored === null) return null
    return JSON.parse(stored) as AuthorizationGrant
  }
}

/**
 * Where a code's grant lives: under the code's SHA-256, never the code.
 *
 * Whoever can read Redis — its backups, `MONITOR`, another tenant of a shared
 * instance — must not be able to redeem what they read, and a code carries 256
 * random bits, so a fast hash is all it takes. No namespace spelled here: the
 * client's `keyPrefix` puts it under `REDIS_KEY_PREFIX`, as it does every key.
 */
function keyOf(code: string): string {
  return `oauthcode:${createHash('sha256').update(code).digest('hex')}`
}
