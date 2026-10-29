import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Controller, Delete, Get, Logger, Post, Req, Res, UseGuards } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { ServeGuard } from '../app/serve.guard'
import { McpAuthGuard } from './mcp-auth.guard'
import { McpRateLimitGuard } from './mcp-rate-limit.guard'
import { McpServerFactory } from './mcp-server.factory'

/** What a GET or DELETE is told: the transport's streams are not offered here. */
const NO_STREAMS = {
  error: 'method_not_allowed',
  message: 'This server opens no streams; POST a JSON-RPC message.',
} as const

/**
 * The MCP endpoint: Streamable HTTP, stateless (design §6.1).
 *
 * Every POST is complete in itself — a server built for the token's actor, a
 * transport with no session id, one JSON-RPC exchange, both torn down when the
 * response closes. Nothing is kept between requests, which is what lets the
 * endpoint sit behind a plain load balancer across any number of pods with no
 * affinity, and what makes "revoked" mean "refused at the next request": the
 * guard runs on every one.
 *
 * Mounted on the Express instance Nest already owns, rather than as a second
 * server, so the request id, the body limit (`JSON_BODY_LIMIT`, applied by
 * `JsonBodyMiddleware` before this sees the body), CORS and the error envelope
 * are the API's own. The handler takes `@Res()` because the SDK writes the
 * response itself; Nest neither serialises a return value nor sets a status.
 *
 * In this order: `SERVE_MCP` first, so an instance that does not serve MCP
 * never verifies a token for it; then the bearer, so a stranger is challenged
 * before anything is counted; then the per-token budget. No cookie is read
 * here and none is written — no guard on this route touches the session, and
 * the transport sets no `Set-Cookie` (§10).
 *
 * Out of the OpenAPI document: it describes the REST surface, and this one is
 * described by the MCP specification.
 */
@ApiExcludeController()
@Controller()
@UseGuards(ServeGuard('mcp'))
export class McpController {
  private readonly logger = new Logger(McpController.name)

  constructor(private readonly servers: McpServerFactory) {}

  @Post('mcp')
  @UseGuards(McpAuthGuard, McpRateLimitGuard)
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    // Always set by `McpAuthGuard`; missing, the route was wired without it.
    if (!req.actor) throw new Error('McpController needs McpAuthGuard in front of it')

    const server = this.servers.create(req.actor)
    const transport = new StreamableHTTPServerTransport({
      // No session: the stateless mode, in which the transport issues no
      // `Mcp-Session-Id` and accepts any request without an `initialize`
      // before it on the same server.
      sessionIdGenerator: undefined,
      // One JSON body per POST rather than an event stream: a stateless
      // server has nothing to send after the answer, so a stream would only
      // be a slower way to deliver one message.
      enableJsonResponse: true,
    })
    // Whichever way the response ends — answered, or the client gone — the
    // pair is released. Their `close` failing has nobody left to tell.
    res.on('close', () => {
      transport.close().catch(() => undefined)
      server.close().catch(() => undefined)
    })

    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } catch (err) {
      // Nothing written yet: the API's exception filter answers it, as it
      // answers any other route's failure — a logged 500 in the usual
      // envelope rather than a request left open.
      if (!res.headersSent) throw err
      // An answer already begun cannot be replaced, only finished; ending it
      // is what keeps the client from waiting on a body that will not come.
      // The message alone: a stack here could carry nothing of the bearer,
      // but there is no reason to find out.
      this.logger.error(
        `MCP answer failed part-way: ${err instanceof Error ? err.message : String(err)}`,
      )
      res.end()
    }
  }

  /**
   * No server-initiated stream (§6.1): the specification lets a server that
   * opens none answer the GET with 405, and a client then carries on over
   * POST alone. `Allow` says what would have worked, as RFC 9110 asks of a 405.
   * Not behind the bearer: refusing a method this server never offers says
   * nothing about anybody's token.
   */
  @Get('mcp')
  noStream(@Res() res: Response): void {
    res.status(405).set('Allow', 'POST').json(NO_STREAMS)
  }

  /** Nothing to end either: there is no session for a DELETE to close. */
  @Delete('mcp')
  noSession(@Res() res: Response): void {
    res.status(405).set('Allow', 'POST').json(NO_STREAMS)
  }
}
