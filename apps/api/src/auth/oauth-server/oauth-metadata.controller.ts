import { Controller, Get, UseGuards } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { ServeGuard } from '../../app/serve.guard'
import { ConfigService } from '../../config/config.module'
import { USER_SCOPES } from './user-scopes'

/**
 * The authorization server metadata document (RFC 8414, design §5.1).
 *
 * What an MCP client reads after `/mcp` has told it where to sign in: every
 * endpoint of the flow, and the only choices this server offers — the code
 * grant, PKCE with `S256`, public clients. A client that finds `S256` missing
 * here is required by the MCP specification to refuse to proceed, so the list
 * is part of the contract, not decoration.
 *
 * Out of the OpenAPI document: it describes `/api/v1` and `/d/v1` for SDK
 * generators, and this is a fixed document under `/.well-known` whose shape
 * belongs to an RFC. Guarded by the API's switch because it describes the
 * endpoints that issue tokens, which are API routes: an MCP-only instance names
 * the full instance as its issuer, and this document is fetched from there.
 * The guard rather than `RoleGateMiddleware`, which only covers `/api` and `/d`.
 */
@ApiExcludeController()
@Controller('.well-known')
@UseGuards(ServeGuard('api'))
export class OAuthMetadataController {
  constructor(private readonly config: ConfigService) {}

  @Get('oauth-authorization-server')
  metadata() {
    const issuer = this.config.get().mcp.issuerUrl
    // `issuer` exactly as configured — a client compares it as a string with
    // the one it was sent to — and the endpoints under it without the
    // doubled slash a configured trailing one would otherwise produce.
    const base = issuer.replace(/\/+$/, '')
    return {
      issuer,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/api/v1/oauth/token`,
      registration_endpoint: `${base}/api/v1/oauth/register`,
      revocation_endpoint: `${base}/api/v1/oauth/revoke`,
      // RFC 8414 defaults this to `client_secret_basic`, which a public client
      // has no secret for; said outright so a client does not go looking.
      revocation_endpoint_auth_methods_supported: ['none'],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...USER_SCOPES],
    }
  }
}
