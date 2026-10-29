import { Controller, Get, UseGuards } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { ServeGuard } from '../app/serve.guard'
import { USER_SCOPES } from '../auth/oauth-server/user-scopes'
import { ConfigService } from '../config/config.module'
import { mcpResourceUrl } from './mcp-urls'

/**
 * The protected-resource metadata document (RFC 9728, design §5.1).
 *
 * What a client fetches after `/mcp` has answered it 401: which resource this
 * is, and which authorization server issues tokens for it. That server is
 * `MCP_ISSUER_URL`, which is this instance unless it is the MCP-only half of a
 * split deployment — then it names the full instance, and the token minted
 * there works here because both read the same database.
 *
 * Served at the RFC's path for `/mcp` and at the bare root as well, for
 * clients that look there first; one document, so the two cannot disagree.
 * Out of the OpenAPI document, as the authorization server's metadata is: its
 * shape belongs to an RFC. Gated on `SERVE_MCP` by the guard rather than by
 * `RoleGateMiddleware`, which only covers `/api` and `/d`.
 */
@ApiExcludeController()
@Controller('.well-known')
@UseGuards(ServeGuard('mcp'))
export class McpMetadataController {
  constructor(private readonly config: ConfigService) {}

  @Get('oauth-protected-resource/mcp')
  forMcp() {
    return this.metadata()
  }

  @Get('oauth-protected-resource')
  atRoot() {
    return this.metadata()
  }

  private metadata() {
    const { baseUrl, mcp } = this.config.get()
    return {
      resource: mcpResourceUrl(baseUrl),
      authorization_servers: [mcp.issuerUrl],
      scopes_supported: [...USER_SCOPES],
      // A header and only a header: a token in a query string ends up in
      // access logs, and a form body is not something a JSON-RPC POST has.
      bearer_methods_supported: ['header'],
    }
  }
}
