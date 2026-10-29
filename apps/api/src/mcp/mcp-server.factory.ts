import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Injectable } from '@nestjs/common'
import type { Actor } from '../auth/actor'
import { apiVersion } from '../openapi/workspace'
import { INSTRUCTIONS } from './instructions'
import { registerTools, ToolServices } from './tools'

/**
 * Builds the MCP server one request is answered by (design §6.1).
 *
 * One per request, because the endpoint is stateless: there is no session for
 * a server to outlive the request in, and building it for the actor the guard
 * found is what lets each tool be registered — or left out — for exactly that
 * token's scopes (§6.3).
 *
 * Injectable so the tools can reach the services they call through it: a tool
 * calls the service its controller calls, never the API over HTTP.
 */
@Injectable()
export class McpServerFactory {
  /** The package's own version, read once: it cannot change while the process runs. */
  private readonly version = apiVersion()

  constructor(private readonly tools: ToolServices) {}

  /** A server for `actor`, with the tools its scopes cover and no others. */
  create(actor: Actor): McpServer {
    const server = new McpServer(
      { name: 'quillet', version: this.version },
      {
        instructions: INSTRUCTIONS,
        // Declared up front rather than left to the first registered tool, so
        // a token whose scopes cover no tool still gets a `tools/list` that
        // answers `[]` instead of "method not found" (§6.4: tools only).
        capabilities: { tools: {} },
      },
    )
    // The SDK declares `listChanged: true` with its tool handlers. A stateless
    // server has no stream to send that notification on, so the promise is
    // withdrawn before anything connects — a client must not wait for it.
    server.server.registerCapabilities({ tools: { listChanged: false } })
    registerTools(server, actor, this.tools)
    return server
  }
}
