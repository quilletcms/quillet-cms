import { Injectable, type NestMiddleware } from '@nestjs/common'
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express'
import { ConfigService } from '../../config/config.module'

/**
 * `express.json` at one limit, wrapped so a body it cannot read travels
 * through Nest.
 *
 * Express reports a body it could not read by calling `next(err)`, which walks
 * the *Express* error chain rather than Nest's — so the caller would get
 * Express's default HTML page instead of this API's error envelope. Rejecting
 * instead sends the same failure through `FieldErrorFilter` like every other
 * error in the application, and there is exactly one place that decides what a
 * refusal looks like on the wire.
 *
 * Shared by the two parsers below it, so a second limit is a second number
 * rather than a second copy of this.
 */
export function readJsonBody(
  parse: RequestHandler,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  return new Promise<void>((resolve, reject) => {
    parse(req, res, (err?: unknown) => {
      if (err) {
        reject(err instanceof Error ? err : new Error(String(err)))
        return
      }
      next()
      resolve()
    })
  })
}

/**
 * The body parser every route gets, sized from `JSON_BODY_LIMIT`.
 *
 * Nest's built-in parser is disabled at `NestFactory.create` time and replaced
 * by this, for two reasons.
 *
 * The limit is the first: Nest's default is 100kB, and `sync/bulk` takes up to
 * 500 documents in one transaction — a real content repository's push is
 * megabytes, so the default made the endpoint's own maximum unreachable.
 *
 * Where it is mounted is the second — see `readJsonBody` above.
 */
@Injectable()
export class JsonBodyMiddleware implements NestMiddleware {
  private readonly parse: RequestHandler

  constructor(config: ConfigService) {
    this.parse = express.json({ limit: config.get().jsonBodyLimit })
  }

  use(req: Request, res: Response, next: NextFunction): Promise<void> {
    return readJsonBody(this.parse, req, res, next)
  }
}

/**
 * The same parser at `IMPORT_MAX_BYTES`, mounted on the import route alone.
 *
 * An archive's metadata is every version of every document with its body, which
 * is tens of megabytes for a real project — nothing like what a push needs. So
 * the ceiling is raised for one route rather than for the whole API: a body
 * limit is a denial-of-service control, and raising it everywhere so that one
 * endpoint can work would give every other endpoint the same allowance.
 *
 * Registered *before* `JsonBodyMiddleware` in `AppModule`. Order is the whole
 * mechanism: `body-parser` marks a request it has read and every later parser
 * skips one that is marked, so the import route is parsed here at its own limit
 * and the general parser leaves it alone, while every other route reaches that
 * parser unread.
 */
@Injectable()
export class ImportBodyMiddleware implements NestMiddleware {
  private readonly parse: RequestHandler

  constructor(config: ConfigService) {
    this.parse = express.json({ limit: config.get().importMaxBytes })
  }

  use(req: Request, res: Response, next: NextFunction): Promise<void> {
    return readJsonBody(this.parse, req, res, next)
  }
}
