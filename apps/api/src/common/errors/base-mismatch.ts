import { HttpException, HttpStatus } from '@nestjs/common'

/** One entry whose base is not what the server holds, with what it holds now. */
export type BaseConflict = {
  key: string
  locale: string
  remoteVersion: number | null
  remoteHash: string | null
}

/** The body a push whose picture of the server is out of date sees. */
export type BaseMismatchBody = {
  error: 'base_mismatch'
  message: string
  conflicts: BaseConflict[]
}

/** The one sentence that says what to do about it. */
export const BASE_MISMATCH = 'Another writer changed these documents; pull and retry.'

/**
 * A push whose picture of the server is out of date.
 *
 * Its own code rather than `conflict`: that one means "you lost a race, retry
 * as you are", this one means "what you are holding is stale, pull first" — a
 * CLI has to tell them apart, and a status code cannot.
 *
 * `conflicts` names every stale entry rather than the first, for the reason the
 * batch 403 does: a working copy told about one of six out-of-date files would
 * need six pushes to learn what it actually has to pull.
 */
export class BaseMismatchException extends HttpException {
  constructor(conflicts: BaseConflict[]) {
    const body: BaseMismatchBody = { error: 'base_mismatch', message: BASE_MISMATCH, conflicts }
    super(body, HttpStatus.CONFLICT)
  }
}
