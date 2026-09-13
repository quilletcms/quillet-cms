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
 * The sentence a component in use gets, beside `IN_USE` for a document.
 *
 * Its own words because it is its own situation: a document is *pointed at* and
 * a component is *bound to*, and "remove those references first" is advice
 * nobody bound to a component can act on — what they do is stop using it, or
 * delete the instances (§8.5).
 */
export const COMPONENT_IN_USE = 'This component is in use.'

/**
 * The sentence a folder's `_index` gets when its `defaultSchema` is what binds
 * the documents under it.
 *
 * The same envelope and the same register as `COMPONENT_IN_USE`, because it is
 * the other half of one rule: deleting the component was already refused 409
 * naming those very documents, and deleting the folder that binds them to it
 * was a 204 with no guard at all — which left every one of them bound to
 * nothing, so the next ordinary save stored its rich text raw and delivery
 * served it. `usedBy` names them for the same reason it does there: a caller
 * told only that something is bound has nothing to go and change.
 */
export const FOLDER_BINDS_DOCUMENTS = 'This folder binds documents to a component.'

/**
 * The sentence a delete refused for holding a key's binding gets.
 *
 * A schema binds a *key*, and the default locale's row is where that binding
 * is written down — so deleting that row would take the binding away from
 * every translation of the key, whose prose would then be stored and served
 * unsanitised. The delete rebinds them instead, stamping the name it resolved
 * onto each remaining row inside the same call; past `MAX_REBOUND` rows it
 * refuses rather than leave any of them unbound. Fail closed: the caller
 * deletes the translations first, which is a thing they can do.
 */
export const BINDS_TRANSLATIONS =
  'This document binds more translations than one delete can rebind; delete those first.'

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
  /**
   * `message` because there are two situations and one envelope: a document
   * something points at, and a component something is bound to (§8.5). One
   * machine code, so a client branches on `error` once and reads the sentence
   * for the rest.
   */
  constructor(usedBy: InUseReferrer[], message: string = IN_USE) {
    const body: InUseBody = { error: 'in_use', message, usedBy }
    super(body, HttpStatus.CONFLICT)
  }
}
