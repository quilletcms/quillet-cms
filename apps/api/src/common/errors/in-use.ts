import { HttpException, HttpStatus } from '@nestjs/common'

/** One live document that points at the one somebody is trying to remove. */
export type InUseReferrer = { key: string; locale: string }

/** The body a delete refused for being referenced sees. */
export type InUseBody = {
  error: 'in_use'
  message: string
  usedBy: InUseReferrer[]
}

/** The one sentence that says what to do about it. */
export const IN_USE =
  'This document is referenced by other documents; remove those references first.'

/**
 * How many referrers one refusal names.
 *
 * A component used by four hundred pages is a fact somebody has to act on
 * page by page, and the first fifty are enough to see what kind of thing is
 * pointing at it. The references endpoint answers the same question in full
 * (§4.3), which is where a caller goes when fifty was not enough.
 */
export const MAX_USED_BY = 50

/**
 * A delete refused because live content still points at the document.
 *
 * Its own code rather than `conflict`: that one means "you lost a race, retry
 * as you are", and this one means "the request is exactly what you meant and
 * the answer is still no". 409 rather than 422 because nothing in the request
 * is wrong — the state of the environment is what refuses it, and the caller
 * fixes that by editing *other* documents.
 *
 * `usedBy` names the referrers rather than counting them, for the reason the
 * batch 403 does: a person told only that something uses this document has no
 * way to go and change it.
 */
export class InUseException extends HttpException {
  constructor(usedBy: InUseReferrer[]) {
    const body: InUseBody = { error: 'in_use', message: IN_USE, usedBy }
    super(body, HttpStatus.CONFLICT)
  }
}
