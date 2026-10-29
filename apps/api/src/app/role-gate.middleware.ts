import { Injectable, NotFoundException, type NestMiddleware } from '@nestjs/common'
import type { NextFunction, Request, Response } from 'express'
import { ConfigService } from '../config/config.module'
import { API_NOT_SERVED } from './roles'

export { API_NOT_SERVED }

/**
 * Closes `/api` and `/d` on an instance whose `SERVE_API` is off (§8).
 *
 * A gate rather than a module left out: every module loads under every
 * combination of switches, because the services behind the management routes
 * are the same ones MCP's tools and the event listeners use, and an
 * unregistered route and a gated one cost the same at runtime.
 *
 * A middleware rather than a guard on each controller, for two reasons. It
 * sits in front of everything a route would otherwise do first — the body
 * parser, the session check, a rate limit spending a Redis round trip — so a
 * request to a surface this instance does not serve is refused without any of
 * them having an opinion about it. And it covers the misses too: a guard only
 * runs on a route that exists, so `/api/v1/typo` would still have come back as
 * the framework's `Cannot GET`, which on this instance is the wrong reason.
 *
 * Thrown rather than written, so the refusal goes through `FieldErrorFilter`
 * like every other error and comes out in this API's own envelope:
 * `{ error: 'not_found', message: API_NOT_SERVED }`.
 *
 * The probes are not under either prefix and never reach this: an instance
 * serving only MCP, or only the dashboard, is still a pod an orchestrator
 * has to be able to watch.
 */
@Injectable()
export class RoleGateMiddleware implements NestMiddleware {
  constructor(private readonly config: ConfigService) {}

  use(_req: Request, _res: Response, next: NextFunction) {
    if (!this.config.get().serve.api) throw new NotFoundException(API_NOT_SERVED)
    next()
  }
}
