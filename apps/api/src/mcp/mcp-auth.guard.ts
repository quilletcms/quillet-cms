import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { bearerTokenCredentials, tokenActor } from '../auth/guards/personal-token.guard'
import { PersonalTokensService } from '../auth/personal-tokens/personal-tokens.service'
import { ConfigService } from '../config/config.module'
import { INVALID_KEY } from '../keys/guards/api-key.guard'
import { protectedResourceMetadataUrl } from './mcp-urls'

/**
 * Lets a request onto `/mcp` only with a personal token as its bearer (§6.2),
 * and sets `req.actor` to the person who minted it, as `PersonalTokenGuard`
 * does on the REST API — through the same `tokenActor`, so a token is the same
 * actor, with the same scopes, on both surfaces.
 *
 * **The bearer and nothing else.** Not `ActorGuard`, which prefers a session
 * cookie when one is present: a browser attaches that cookie by itself, and
 * `/mcp` allows every origin (§6.1), so honouring it here would let any page
 * act as whoever is signed in. Not Basic either, which is how the CLI sends a
 * token to `/api/v1` and not how an MCP client sends anything. A request with
 * a good session and a bad bearer is a bad bearer.
 *
 * **Every refusal is an HTTP 401 with the challenge**, never a JSON-RPC error,
 * because the status is what makes a client re-run the sign-in, and the
 * `WWW-Authenticate` header is how it finds where (§5.1). The header goes on
 * the response *before* the throw: `FieldErrorFilter` answers on the same
 * response object, so what is set here survives into the 401 it writes. A
 * token that was presented and refused — unknown, revoked, expired — adds
 * `error="invalid_token"`; nothing presented, or a bearer that is not a
 * Quillet token at all, gets the bare challenge (§6.2). The body is the same
 * `INVALID_KEY` every credential failure in this API answers with.
 *
 * Verification is `PersonalTokensService.verify`, which reads the row on every
 * request and caches only the hash comparison, so a revocation or an expiry
 * between two calls is a 401 on the second one, on every pod. The bearer is
 * never logged: nothing here writes a line, and what the service logs names
 * the token id at most.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: PersonalTokensService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp()
    const req = http.getRequest<Request>()
    const credentials = bearerTokenCredentials(req.headers.authorization)
    if (!credentials) this.refuse(http.getResponse<Response>(), false)

    const token = await this.tokens.verify(credentials.keyId, credentials.secret)
    if (!token) this.refuse(http.getResponse<Response>(), true)

    req.actor = tokenActor(token)
    return true
  }

  /** The 401, with the challenge set on `res` first. */
  private refuse(res: Response, presented: boolean): never {
    const metadata = protectedResourceMetadataUrl(this.config.get().baseUrl)
    res.setHeader(
      'WWW-Authenticate',
      `Bearer resource_metadata="${metadata}"` + (presented ? ', error="invalid_token"' : ''),
    )
    throw new UnauthorizedException(INVALID_KEY)
  }
}
