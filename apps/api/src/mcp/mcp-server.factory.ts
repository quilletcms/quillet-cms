import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Injectable } from '@nestjs/common'
import type { Actor } from '../auth/actor'
import { apiVersion } from '../openapi/workspace'
import { INSTRUCTIONS } from './instructions'

/**
 * Builds the MCP server one request is answered by (design §6.1).
 *
 * One per request, because the endpoint is stateless: there is no session for
 * a server to outlive the request in, and building it for the actor the guard
 * found is what lets each tool be registered — or left out — for exactly that
 * token's scopes (§6.3). The tools are registered here, by the tasks that add
 * them; until then the server answers `initialize` and an empty `tools/list`.
 *
 * Injectable so the tools can reach the services they call through it: a tool
 * calls the service its controller calls, never the API over HTTP.
 */
@Injectable()
export class McpServerFactory {
  /** The package's own version, read once: it cannot change while the process runs. */
  private readonly version = apiVersion()

  /**
   * A server for `actor`: the tools will be registered for it, and nothing
   * reads it until they are — hence the underscore, which the first tool's
   * registration takes away.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the tool tasks register against it.
  create(_actor: Actor): McpServer {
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
    return server
  }
}
