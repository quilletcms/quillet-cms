import { Module } from '@nestjs/common'
import { AssetsModule } from '../assets/assets.module'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemasModule } from '../schemas/schemas.module'
import { McpAuthGuard } from './mcp-auth.guard'
import { McpMetadataController } from './mcp-metadata.controller'
import { McpRateLimitGuard } from './mcp-rate-limit.guard'
import { McpServerFactory } from './mcp-server.factory'
import { McpController } from './mcp.controller'
import { ToolServices } from './tools'
import { ToolContextResolver } from './tools/tool-context'

/**
 * The MCP surface (design §6): `/mcp`, and the protected-resource metadata
 * that tells a client where to sign in for it.
 *
 * Always loaded, as every module is; `SERVE_MCP` is a guard on its routes
 * rather than a reason to leave it out (§8.3). It imports `AuthModule` for
 * `PersonalTokensService` — the endpoint reads a bearer and nothing else, so
 * the session store is not needed here — and the four content modules for the
 * services the tools call, which are the ones their controllers call (§6.3).
 * Nothing imports this module back, so none of that is a cycle. `ConfigModule`
 * and the Redis client the rate limit counts in are global.
 */
@Module({
  imports: [AuthModule, ProjectsModule, DocumentsModule, SchemasModule, AssetsModule],
  controllers: [McpController, McpMetadataController],
  // The guards are listed because Nest builds a guard in the module of the
  // controller naming it, as `OAuthServerModule` lists its rate limit.
  providers: [McpServerFactory, McpAuthGuard, McpRateLimitGuard, ToolServices, ToolContextResolver],
})
export class McpModule {}
