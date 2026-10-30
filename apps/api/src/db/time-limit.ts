/** Mongo's "the operation ran past its `maxTimeMS`" code. */
const MAX_TIME_MS_EXPIRED = 50

/**
 * Whether a read failed because Mongo gave up on it at its `maxTimeMS`.
 *
 * Read off the code, as `isDuplicateKeyOn` reads a write's: the driver's
 * message is for people and may change, the code is the server's contract.
 */
export function isTimeLimitExceeded(err: unknown): boolean {
  return (
    typeof err === 'object' && err !== null && 'code' in err && err.code === MAX_TIME_MS_EXPIRED
  )
}
