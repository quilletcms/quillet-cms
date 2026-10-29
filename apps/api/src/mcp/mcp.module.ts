import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { McpAuthGuard } from './mcp-auth.guard'
import { McpMetadataController } from './mcp-metadata.controller'
import { McpRateLimitGuard } from './mcp-rate-limit.guard'
import { McpServerFactory } from './mcp-server.factory'
import { McpController } from './mcp.controller'

/**
 * The MCP surface (design §6): `/mcp`, and the protected-resource metadata
 * that tells a client where to sign in for it.
 *
 * Always loaded, as every module is; `SERVE_MCP` is a guard on its routes
 * rather than a reason to leave it out (§8.3). It imports `AuthModule` for
 * `PersonalTokensService` alone — the endpoint reads a bearer and nothing
 * else, so the session store is not needed here. `ConfigModule` and the Redis
 * client the rate limit counts in are global.
 */
@Module({
  imports: [AuthModule],
  controllers: [McpController, McpMetadataController],
  // The guards are listed because Nest builds a guard in the module of the
  // controller naming it, as `OAuthServerModule` lists its rate limit.
  providers: [McpServerFactory, McpAuthGuard, McpRateLimitGuard],
})
export class McpModule {}
