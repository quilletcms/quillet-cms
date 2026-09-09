import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost } from '@nestjs/common'
import type { ExceptionFilter } from '@nestjs/common'
import type { Response } from 'express'

/** What the caller sees when something failed for a reason that is not theirs. */
const INTERNAL_ERROR_BODY = {
  error: 'internal',
  message: 'Something went wrong.',
} as const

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
