import { HttpException, HttpStatus } from '@nestjs/common'

/** The body a removal refused for the credential still working sees. */
export type NotRevokedBody = { error: 'not_revoked'; message: string }

/**
 * A removal refused because the credential still authenticates.
 *
 * Removing is the second step of two, never the first: revoking stops the
 * credential and keeps its row as evidence, and only a row that is already
 * evidence may be let go. 409 rather than 422 because nothing in the request
 * is wrong — the state of the credential is what refuses it, and the caller
 * fixes that by revoking. Its own code rather than `conflict`, which means
 * "you lost a race, retry as you are"; retrying this as it is would be refused
 * again.
 *
 * `subject` is the noun of the sentence — "token", "key" — so the same refusal
 * reads right from every route that removes a revoked credential.
 */
export class NotRevokedException extends HttpException {
  constructor(subject: string) {
    const body: NotRevokedBody = {
      error: 'not_revoked',
      message: `Revoke the ${subject} before removing it.`,
    }
    super(body, HttpStatus.CONFLICT)
  }
}
