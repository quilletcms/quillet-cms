import { Inject, Injectable } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { REDIS } from '../db/redis.module'

// No namespace of its own: the client's `keyPrefix` puts every key under the
// installation's, exactly as `runner.ts` leaves `ratelimit:webhook:…` bare.
export const LEASE_KEY = 'wh:leader'
export const LEASE_TTL_MS = 30_000
export const LEASE_RENEW_MS = 10_000

// Compare-and-PEXPIRE / compare-and-DEL as one script each, so a replica that
// lost the lease during a GC pause cannot renew or delete somebody else's.
const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`

/**
 * Which replica polls (§6.2). Every replica tries on every tick; one wins and
 * polls Mongo; the rest sleep. A leader that dies stops renewing and the
 * lease lapses within thirty seconds. This exists so ten replicas are not ten
 * pollers of one collection — not for correctness, which is the Mongo claim.
 */
@Injectable()
export class LeaderLease {
  readonly instanceId = randomBytes(8).toString('hex')
  private held = false
  private renewedAt = 0

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  get holding(): boolean {
    return this.held
  }

  /** Whether this instance holds the lease now — taken, kept, or renewed if ten seconds have passed. */
  async tryLead(now: number): Promise<boolean> {
    if (this.held) {
      if (now - this.renewedAt < LEASE_RENEW_MS) return true
      const renewed = await this.redis.eval(RENEW, 1, LEASE_KEY, this.instanceId, LEASE_TTL_MS)
      this.held = renewed === 1
      if (this.held) this.renewedAt = now
      return this.held
    }
    const set = await this.redis.set(LEASE_KEY, this.instanceId, 'PX', LEASE_TTL_MS, 'NX')
    this.held = set === 'OK'
    if (this.held) this.renewedAt = now
    return this.held
  }

  /** On shutdown: hand the lease over at once rather than in thirty seconds. Best effort. */
  async release(): Promise<void> {
    if (!this.held) return
    this.held = false
    await this.redis.eval(RELEASE, 1, LEASE_KEY, this.instanceId).catch(() => undefined)
  }
}
