import { HttpException, HttpStatus } from '@nestjs/common'

/** The body a removal refused for the key still working sees. */
export type NotRevokedBody = { error: 'not_revoked'; message: string }

export const NOT_REVOKED = 'Revoke the key before removing it.'

/**
 * A removal refused because the key still authenticates.
 *
 * Removing is the second step of two, never the first: revoking stops the key
 * and keeps its row as evidence, and only a row that is already evidence may
 * be let go. 409 rather than 422 because nothing in the request is wrong — the
 * state of the key is what refuses it, and the caller fixes that by revoking.
 * Its own code rather than `conflict`, which means "you lost a race, retry as
 * you are"; retrying this as it is would be refused again.
 */
export class NotRevokedException extends HttpException {
  constructor() {
    const body: NotRevokedBody = { error: 'not_revoked', message: NOT_REVOKED }
    super(body, HttpStatus.CONFLICT)
  }
}
