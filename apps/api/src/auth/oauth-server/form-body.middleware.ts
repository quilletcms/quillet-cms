import { Injectable, type NestMiddleware } from '@nestjs/common'
import express, { type NextFunction, type Request, type Response } from 'express'
import { readJsonBody } from '../../common/http/json-body.middleware'

/**
 * The form parser for the two routes an OAuth client posts to as
 * `application/x-www-form-urlencoded` — the token endpoint (RFC 6749 §4.1.3)
 * and revocation (RFC 7009 §2.1) — and only those.
 *
 * Registered in `AppModule` *before* `JsonBodyMiddleware`, as
 * `ImportBodyMiddleware` is, and for the same reason: `body-parser` marks a
 * request it has read and every later parser skips it. A JSON body is not
 * read here (wrong type) and so still reaches the general parser; the handler
 * refuses it by its media type, with `invalid_request`, rather than accepting
 * a token request in a shape the RFC does not allow.
 *
 * `extended: false` is Node's `querystring`, which has no nesting — the
 * fields are flat strings and nothing more is needed — and a repeated field
 * arrives as an array, which the handler refuses as RFC 6749 §3.2 asks. 16kB
 * is far beyond five short fields and far below anything worth sending.
 * Through `readJsonBody`, which is about routing a parse failure through Nest
 * rather than about JSON.
 */
@Injectable()
export class FormBodyMiddleware implements NestMiddleware {
  private readonly parse = express.urlencoded({ extended: false, limit: '16kb' })

  use(req: Request, res: Response, next: NextFunction): Promise<void> {
    return readJsonBody(this.parse, req, res, next)
  }
}
