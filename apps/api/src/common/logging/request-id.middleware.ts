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
 * Adopts the caller's `x-request-id` when there is one so a trace survives the
 * proxy hop, and mints one otherwise. Always echoed back: the dashboard quotes
 * it in bug reports, which is the only way to find the matching log lines.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const header = req.headers['x-request-id']
    const incoming = Array.isArray(header) ? header[0] : header
    const requestId = incoming?.trim() ? incoming.trim() : randomUUID()
    res.setHeader('x-request-id', requestId)
    // `run` wraps the rest of the chain, so the store is live for the handler,
    // its services, and any exception filter that later reports the failure.
    requestContext.run({ requestId }, next)
  }
}
