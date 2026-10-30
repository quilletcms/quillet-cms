import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { INestApplication } from '@nestjs/common'
import type { AddressInfo } from 'node:net'

/**
 * The port the harness's app is listening on.
 *
 * `withTestApp` already listens, on a port of its own; the SDK client needs a
 * URL rather than a server object, so it is read back off the listener.
 */
export function listeningPort(app: INestApplication): number {
  return (app.getHttpServer().address() as AddressInfo).port
}

/** Connects SDK clients to one app's `/mcp`, and closes every one it opened. */
export type McpClients = {
  /** A connected client presenting `bearer`, as Claude Desktop or Claude Code would. */
  connect: (bearer: string) => Promise<Client>
  /** Closes everything `connect` opened; for an `afterEach`, whatever happened. */
  closeAll: () => Promise<void>
}

/**
 * The SDK's own client over Streamable HTTP, against the test app.
 *
 * The realistic caller — it is what Claude Desktop, Claude Code and the
 * Inspector are built on — so a test that passes through it passes for them.
 * `port` is a function because a suite learns it in `beforeAll`, after this
 * is built.
 */
export function mcpClients(port: () => number): McpClients {
  const open: Client[] = []
  return {
    connect: async (bearer) => {
      const client = new Client({ name: 'test', version: '0' })
      const transport = new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port()}/mcp`),
        { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } },
      )
      await client.connect(transport)
      open.push(client)
      return client
    },
    closeAll: async () => {
      await Promise.all(open.splice(0).map((c) => c.close().catch(() => undefined)))
    },
  }
}
