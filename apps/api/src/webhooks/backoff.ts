/**
 * Fixed delays after each failed attempt (§6.4): 1 m, 5 m, 30 m, 2 h, 12 h.
 *
 * Fixed rather than jittered because the fan-out is small and the schedule is
 * something an owner can read in the sheet; constants rather than
 * configuration because nothing in the documentation should invite a
 * deployment to retry for a week.
 */
export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 43_200_000] as const

/** Six attempts for every event but `ping`, which gets one. */
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1
export const PING_MAX_ATTEMPTS = 1

/**
 * When the next attempt may be claimed, given how many have been made — or
 * `null` when the one that just failed was the last.
 */
export function nextAttemptAt(
  attemptsMade: number,
  maxAttempts: number,
  failedAt: Date,
): Date | null {
  if (attemptsMade >= maxAttempts) return null
  const delay = RETRY_DELAYS_MS[attemptsMade - 1]
  if (delay === undefined) return null
  return new Date(failedAt.getTime() + delay)
}
