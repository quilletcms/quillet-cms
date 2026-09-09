import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'
import type Redis from 'ioredis'
import { REDIS } from '../../db/redis.module'
import { ConfigService } from '../../config/config.module'

/**
 * A fixed-window counter, per address and per handler, held in Redis.
 *
 * Redis rather than process memory because sessions already live there and the
 * API is meant to scale to several replicas: an in-process counter would give
 * an attacker one full allowance per pod. Per handler, so exhausting the login
 * budget does not also lock the person out of registering.
 *
 * Applied with `@UseGuards` on the handlers that need it — never globally — so
 * no other route can be slowed down by a mistake here.
 *
 * **It fails closed.** If the counter cannot be read — Redis unreachable, the
 * key holding the wrong type, an aborted `MULTI` — the request is refused with
 * 503 and the reason is logged, rather than waved through. Failing open would
 * turn any pressure on Redis into an open door on exactly the two endpoints
 * worth attacking, and neither of them can do its job without Redis anyway:
 * a login that got past this guard could not mint a session.
 *
 * **Per-address accounting depends on `TRUST_PROXY`.** Express derives `req.ip`
 * from that setting; left at 0 behind a load balancer, every caller arrives as
 * the proxy's address and the limit becomes one shared global budget.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name)

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { authRateLimit, authRateLimitWindowMs } = this.config.get()
    const req = context.switchToHttp().getRequest<Request>()
    const route = `${context.getClass().name}.${context.getHandler().name}`
    const key = `q:ratelimit:${route}:${req.ip ?? 'unknown'}`

    const hits = await this.count(key, authRateLimitWindowMs)
    if (hits > authRateLimit) {
      throw new HttpException(
        { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
    return true
  }

  /** Hits recorded against `key` so far in this window, this one included. */
  private async count(key: string, windowMs: number): Promise<number> {
    try {
      // One round trip, and the `NX` keeps the window anchored to the first
      // hit: a plain `pexpire` would let a steady stream of requests push the
      // deadline out forever and never reset the count. (`PEXPIRE … NX` needs
      // Redis 7.)
      const result = await this.redis.multi().incr(key).pexpire(key, windowMs, 'NX').exec()
      // `exec()` resolves with one `[error, value]` pair per command and only
      // rejects when the connection itself fails, so a per-command failure is
      // invisible unless the error slot is read. Both matter: a failed
      // `pexpire` would leave a counter with no expiry, locking the address out
      // until someone deleted the key by hand.
      if (!result) throw new Error('the transaction was aborted')
      for (const [error] of result) if (error) throw error

      const hits = result[0][1]
      if (typeof hits !== 'number') throw new Error(`INCR returned ${typeof hits}, not a number`)
      return hits
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.warn(`Rate limit counter unavailable for ${key}: ${reason}`)
      throw new HttpException(
        { error: 'rate_limit_unavailable', message: 'Please try again shortly.' },
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
  }
}
