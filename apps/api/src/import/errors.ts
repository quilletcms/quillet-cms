import { HttpException, HttpStatus } from '@nestjs/common'

/**
 * The three refusals only an import can raise.
 *
 * In this folder rather than in `common/errors/`, which holds the envelopes
 * more than one feature answers with: nothing outside the import routes can
 * refuse a request for any of these reasons, and a shared folder full of
 * single-caller classes stops being a vocabulary.
 *
 * All three are 409 and all three carry a machine code of their own, for the
 * reason `batch_forbidden` does: a client that has to tell them apart cannot do
 * it by status, and the whole of the error contract is one code per envelope.
 */

/** One sentence per environment that is not empty, and the counts behind it. */
export type NotEmptyEnvironment = { env: string; documents: number }

export const NOT_EMPTY = 'An import writes into an empty environment; these still hold documents.'

/**
 * A target environment that already holds content.
 *
 * Refused rather than merged: a restore reproduces a state, and merging one
 * into live content is the promotion design's territory. The counts are in the
 * body so an operator can tell "somebody has been working in here" apart from
 * "this is the environment I meant to make and forgot to".
 */
export class EnvironmentNotEmptyException extends HttpException {
  constructor(environments: NotEmptyEnvironment[]) {
    super({ error: 'not_empty', message: NOT_EMPTY, environments }, HttpStatus.CONFLICT)
  }
}

/** One archived asset this project cannot take under the id the archive gives it. */
export type AssetConflict = { id: string; reason: string }

export const ASSET_CONFLICT =
  'These asset ids cannot be restored as they are; the reason is given per id.'

/**
 * An archived asset the project cannot accept.
 *
 * Three shapes, one code. The same id with different bytes is the one the
 * design names: every `{ "$asset": … }` pointer in the archive would resolve to
 * a file that is not the one it meant. The same *bytes* under a different id is
 * the second, refused here rather than at commit because `(projectId, sha256)`
 * is unique — the insert would fail inside the transaction, and a duplicate key
 * surfacing as a 500 half way through a restore is the worst possible place to
 * learn this. The third is an id another **project** on this instance holds:
 * `Asset._id` is the collection's primary key, so ids are unique across the
 * server rather than within a project, and restoring an archive beside the
 * project it came from asks for ids that are taken.
 */
export class AssetConflictException extends HttpException {
  constructor(conflicts: AssetConflict[]) {
    super(
      { error: 'asset_conflict', message: ASSET_CONFLICT, assets: conflicts },
      HttpStatus.CONFLICT,
    )
  }
}

export const ASSETS_MISSING = 'Some of this import’s asset bytes have not arrived yet.'

/**
 * A commit asked for before every needed asset had been uploaded.
 *
 * The ids are in the body because that is the retry: `GET /import/{id}` says
 * the same thing, and a CLI that lost its upload queue mid-run reads either and
 * carries on.
 */
export class AssetsMissingException extends HttpException {
  constructor(assets: string[]) {
    super({ error: 'assets_missing', message: ASSETS_MISSING, assets }, HttpStatus.CONFLICT)
  }
}
