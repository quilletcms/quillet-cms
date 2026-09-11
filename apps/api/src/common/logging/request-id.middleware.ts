import { Injectable, type NestMiddleware } from '@nestjs/common'
import type { NextFunction, Request, Response } from 'express'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

export type RequestContext = { requestId: string }

/**
 * Carries the current request's id down the call stack without threading it
 * through every signature, so any log line — however deep — can name the
 * request that produced it.
 */
export const requestContext = new AsyncLocalStorage<RequestContext>()

/**
 * What an incoming `x-request-id` has to look like to be adopted.
 *
 * The header is echoed back and written into every log line of the request, so
 * an unbounded one is an unbounded string in the log pipeline and in a response
 * header — and the character class is what keeps a newline out of a JSON log
 * line and a control character out of a header. 128 is longer than any trace id
 * in use.
 */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/

/**
 * Adopts the caller's `x-request-id` when there is one and it fits the grammar
 * above, so a trace survives the proxy hop, and mints one otherwise. Always
 * echoed back: the dashboard quotes it in bug reports, which is the only way to
 * find the matching log lines.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const header = req.headers['x-request-id']
    const incoming = (Array.isArray(header) ? header[0] : header)?.trim()
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : randomUUID()
    res.setHeader('x-request-id', requestId)
    // `run` wraps the rest of the chain, so the store is live for the handler,
    // its services, and any exception filter that later reports the failure.
    requestContext.run({ requestId }, next)
  }
}
