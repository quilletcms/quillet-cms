import { Injectable } from '@nestjs/common'

/**
 * The worker's clock, as a provider.
 *
 * Every "now" in the delivery path — the claim, the lock, the schedule, the
 * signature's `t`, the rotate window — reads this rather than `Date`, so a
 * suite can `jest.spyOn(clock, 'now')` and walk through sixteen hours of
 * backoff in a few hundred milliseconds without faking Node's timers, which
 * the Mongo driver's own would fight.
 */
@Injectable()
export class Clock {
  now(): Date {
    return new Date()
  }
}
