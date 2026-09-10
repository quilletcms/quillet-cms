import { Injectable, type NestMiddleware } from '@nestjs/common'
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express'
import { ConfigService } from '../../config/config.module'

/**
 * The only body parser this API installs, sized from `JSON_BODY_LIMIT`.
 *
 * Nest's built-in parser is disabled at `NestFactory.create` time and replaced
 * by this, for two reasons.
 *
 * The limit is the first: Nest's default is 100kB, and `sync/bulk` takes up to
 * 500 documents in one transaction — a real content repository's push is
 * megabytes, so the default made the endpoint's own maximum unreachable.
 *
 * Where it is mounted is the second. A parser added with `app.use()` is plain
 * Express middleware, and Express reports a body it could not read by calling
 * `next(err)` — which walks the *Express* error chain, not Nest's, so the
 * caller would get Express's default HTML page instead of this API's error
 * envelope. Registered as a Nest middleware and rejecting rather than calling
 * `next(err)`, the same failure travels through `FieldErrorFilter` like every
 * other error in the application, and there is exactly one place that decides
 * what a refusal looks like on the wire.
 */
@Injectable()
export class JsonBodyMiddleware implements NestMiddleware {
  private readonly parse: RequestHandler

  constructor(config: ConfigService) {
    this.parse = express.json({ limit: config.get().jsonBodyLimit })
  }

  use(req: Request, res: Response, next: NextFunction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.parse(req, res, (err?: unknown) => {
        if (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
          return
        }
        next()
        resolve()
      })
    })
  }
}
