import { HttpException, HttpStatus } from '@nestjs/common'

/** The body a caller who lost every attempt at a write sees. */
export type WriteConflictBody = { error: 'conflict'; message: string }

/**
 * Thrown when a write has lost its race as many times as it is allowed to.
 *
 * 409 rather than 500, because nothing is broken: two writers arrived at the
 * same document at the same moment, the unique index settled it — which is what
 * it is there for — and the loser simply has to read again. A 500 would tell
 * the caller to open a bug report about a database that behaved correctly, and
 * would hide the one instruction that actually helps: retry.
 *
 * A fixed body rather than a `fields` map: there is no input to correct, so
 * there is nothing to put under one.
 */
export class WriteConflictException extends HttpException {
  constructor(message: string) {
    const body: WriteConflictBody = { error: 'conflict', message }
    super(body, HttpStatus.CONFLICT)
  }
}
