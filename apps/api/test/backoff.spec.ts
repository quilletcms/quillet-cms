import {
  MAX_ATTEMPTS,
  nextAttemptAt,
  PING_MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
} from '../src/webhooks/backoff'

describe('the retry schedule', () => {
  const failedAt = new Date('2026-09-12T09:14:05.000Z')
  const at = (ms: number) => new Date(failedAt.getTime() + ms)

  it('is 1 m, 5 m, 30 m, 2 h and 12 h after each failure, then nothing', () => {
    expect(RETRY_DELAYS_MS).toEqual([60_000, 300_000, 1_800_000, 7_200_000, 43_200_000])
    expect(nextAttemptAt(1, MAX_ATTEMPTS, failedAt)).toEqual(at(60_000))
    expect(nextAttemptAt(2, MAX_ATTEMPTS, failedAt)).toEqual(at(300_000))
    expect(nextAttemptAt(3, MAX_ATTEMPTS, failedAt)).toEqual(at(1_800_000))
    expect(nextAttemptAt(4, MAX_ATTEMPTS, failedAt)).toEqual(at(7_200_000))
    expect(nextAttemptAt(5, MAX_ATTEMPTS, failedAt)).toEqual(at(43_200_000))
    expect(nextAttemptAt(6, MAX_ATTEMPTS, failedAt)).toBeNull()
  })

  it('adds up to fourteen hours and thirty-six minutes end to end', () => {
    expect(RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0)).toBe(
      14 * 3_600_000 + 36 * 60_000,
    )
  })

  it('gives a ping one attempt and no schedule', () => {
    expect(PING_MAX_ATTEMPTS).toBe(1)
    expect(nextAttemptAt(1, PING_MAX_ATTEMPTS, failedAt)).toBeNull()
  })
})
