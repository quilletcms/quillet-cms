import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost } from '@nestjs/common'
import type { ExceptionFilter } from '@nestjs/common'
import type { Response } from 'express'

/** What the caller sees when something failed for a reason that is not theirs. */
const INTERNAL_ERROR_BODY = {
  error: 'internal',
  message: 'Something went wrong.',
} as const

/** The `error` code a body over `JSON_BODY_LIMIT` comes back with. */
const PAYLOAD_TOO_LARGE = 'payload_too_large'

/**
 * A failure raised by the body parser rather than by application code.
 *
 * `http-errors`, which body-parser raises through, tags every one of these with
 * a `type` and the status it should answer with — `entity.too.large` at 413,
 * `entity.parse.failed` at 400. They are the caller's mistake, not ours, so
 * they are neither logged as incidents nor flattened into a 500.
 */
type BodyParserError = Error & { status: number; type: string; limit?: number }

function asBodyParserError(exception: unknown): BodyParserError | null {
  if (!(exception instanceof Error)) return null
  const { type, status } = exception as Partial<BodyParserError>
  const ours =
    typeof type === 'string' &&
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= HttpStatus.BAD_REQUEST &&
    status < HttpStatus.INTERNAL_SERVER_ERROR
  return ours ? (exception as BodyParserError) : null
}

/**
 * The single place a thrown value becomes a response body.
 *
 * An `HttpException` already carries the body its thrower intended — a
 * `FieldValidationException`'s `{ error, message, fields }` above all — so it is
 * written through untouched. Anything else is a bug or an outage: the caller
 * gets a fixed 500 that says nothing about our internals, while the stack goes
 * to the log under the failing request's id.
 */
@Catch()
export class FieldErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(FieldErrorFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>()

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      const body = exception.getResponse()
      // A 5xx raised deliberately is still an incident worth a log line, but
      // its body was chosen on purpose, so it is not replaced.
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) this.report(exception)
      // Nest's own exceptions answer with an object; `new HttpException('msg',
      // 400)` answers with a bare string, which is wrapped the way Nest's
      // default filter wraps it so no caller sees a change in shape.
      res
        .status(status)
        .json(typeof body === 'string' ? { statusCode: status, message: body } : body)
      return
    }

    const unreadable = asBodyParserError(exception)
    if (unreadable) {
      res.status(unreadable.status).json(bodyParserBody(unreadable))
      return
    }

    this.report(exception)
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(INTERNAL_ERROR_BODY)
  }

  private report(exception: unknown) {
    const stack =
      exception instanceof Error
        ? (exception.stack ?? `${exception.name}: ${exception.message}`)
        : String(exception)
    // Two arguments only: Nest's `Logger` appends its own context, which the
    // JSON logger then reads off the end.
    this.logger.error('Unhandled exception', stack)
  }
}

/**
 * How an unreadable body is reported.
 *
 * A body over the limit gets an envelope of its own, because it is the one
 * failure a client can act on mechanically: a CLI that reads
 * `payload_too_large` splits its batch and pushes again. Everything else the
 * parser refuses — malformed JSON above all — carries the framework's envelope,
 * which is what the contract already documents for a refusal that is about the
 * request as a whole rather than about a field.
 */
function bodyParserBody(error: BodyParserError): object {
  if (error.status !== HttpStatus.PAYLOAD_TOO_LARGE) {
    return { statusCode: error.status, message: error.message }
  }
  const limit = error.limit === undefined ? '' : ` The limit is ${error.limit} bytes.`
  return { error: PAYLOAD_TOO_LARGE, message: `Request body is too large.${limit}` }
}
