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
 * The machine code each status answers with when the thrower named none.
 *
 * `error` is a code in every envelope this API serves — the one field a client
 * branches on — so the framework's human reason phrase cannot be allowed
 * through in the envelopes Nest builds for itself. It also collided: a guard's
 * 403 carried `"Forbidden"` while a refused CLI batch carried `forbidden`, two
 * different answers at one status distinguished only by capitalisation.
 *
 * Named for the statuses this API actually answers with. Anything else falls
 * back to `http_<status>`, which is still a code — mechanically comparable,
 * never localised, and never mistaken for prose.
 */
const CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'bad_request',
  [HttpStatus.UNAUTHORIZED]: 'unauthorized',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'method_not_allowed',
  [HttpStatus.NOT_ACCEPTABLE]: 'not_acceptable',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'unsupported_media_type',
}

function codeFor(status: number): string {
  return CODES[status] ?? `http_${status}`
}

/**
 * The framework's own envelope, which is the one thing that has to be rewritten.
 *
 * Recognised by `statusCode`: every body Nest builds carries it and none of
 * ours does, so the discriminator is the field that is being dropped. Dropped
 * because the HTTP status already says it, and a body repeating it invites a
 * client to read the wrong one — they cannot disagree if only one exists.
 */
function isFrameworkBody(body: object): body is { statusCode: number; message?: unknown } {
  return 'statusCode' in body
}

/** Whatever the framework put in `message`, as one line. */
function messageOf(body: { message?: unknown }, status: number): string {
  if (typeof body.message === 'string') return body.message
  // Only a `ValidationPipe` produces the array form, and this API validates
  // with zod instead — but a body that reached a caller as `["a","b"]` where
  // the contract promised a string would be worse than a joined sentence.
  if (Array.isArray(body.message)) return body.message.join(' ')
  return codeFor(status)
}

/**
 * A failure raised by the body parser rather than by application code.
 *
 * `http-errors`, which body-parser raises through, tags most of these with a
 * `type` and the status it should answer with — `entity.too.large` at 413,
 * `entity.parse.failed` at 400. They are the caller's mistake, not ours, so
 * they are neither logged as incidents nor flattened into a 500.
 *
 * `type` is *not* required, which matters for exactly one shape: a body that
 * announces `Content-Encoding: gzip` and is not gzip. body-parser hands zlib's
 * own error straight through `createError(400, err)`, so it arrives with a
 * status and no category — and a corrupt or truncated upload of a 200MB
 * archive, which is the failure the import route exists to expect, would
 * otherwise be a 500 that pages somebody about the caller's bad file. What is
 * required instead is `http-errors`' own signature, `status` and `statusCode`
 * agreeing, which no application error carries by accident. `HttpException` is
 * handled before this and never reaches it.
 */
type BodyParserError = Error & { status: number; type?: string; limit?: number }

function asBodyParserError(exception: unknown): BodyParserError | null {
  if (!(exception instanceof Error)) return null
  const { type, status, statusCode } = exception as Partial<
    BodyParserError & { statusCode: number }
  >
  const is4xx =
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= HttpStatus.BAD_REQUEST &&
    status < HttpStatus.INTERNAL_SERVER_ERROR
  const ours = is4xx && (typeof type === 'string' || statusCode === status)
  return ours ? (exception as BodyParserError) : null
}

/**
 * The single place a thrown value becomes a response body.
 *
 * An `HttpException` already carries the body its thrower intended — a
 * `FieldValidationException`'s `{ error, message, fields }` above all — so it is
 * written through untouched. The exceptions Nest builds for itself are the one
 * kind that is rewritten: their `error` is a human reason phrase, and every
 * envelope this API serves has to answer `{ error: <code>, message }` or a
 * client cannot branch on the field at all. Anything else is a bug or an
 * outage: the caller gets a fixed 500 that says nothing about our internals,
 * while the stack goes to the log under the failing request's id.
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
      // A body its thrower built — `{ error, message, ... }` — goes out
      // untouched. Everything else is the framework's, and is rewritten into
      // the same envelope so that `error` means one thing across the whole API.
      res.status(status).json(asEnvelope(status, body))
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
 * parser refuses — malformed JSON above all — carries the same envelope every
 * other refusal about the request as a whole carries: `bad_request` and a
 * sentence.
 */
function bodyParserBody(error: BodyParserError): object {
  if (error.status !== HttpStatus.PAYLOAD_TOO_LARGE) {
    return { error: codeFor(error.status), message: error.message }
  }
  const limit = error.limit === undefined ? '' : ` The limit is ${error.limit} bytes.`
  return { error: PAYLOAD_TOO_LARGE, message: `Request body is too large.${limit}` }
}

/**
 * One `{ error, message, ... }` body, whatever the thrower supplied.
 *
 * `new HttpException('msg', 400)` answers with a bare string, and Nest's own
 * exceptions answer with `{ statusCode, error, message }`; both become the
 * envelope the contract documents, so no caller has to know which kind of
 * exception a route happened to raise.
 */
function asEnvelope(status: number, body: string | object): object {
  if (typeof body === 'string') return { error: codeFor(status), message: body }
  if (!isFrameworkBody(body)) return body
  return { error: codeFor(status), message: messageOf(body, status) }
}
