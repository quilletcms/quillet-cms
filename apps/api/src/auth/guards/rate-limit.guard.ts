import { HttpException, HttpStatus, Inject, Injectable, Logger, type Type } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import type { Request, Response } from 'express'
import type Redis from 'ioredis'
import { REDIS } from '../../db/redis.module'
import { ConfigService } from '../../config/config.module'
import type { AppConfig } from '../../config/config.schema'

/**
 * What one budget is: what it is counted against, how big it is, and how long
 * a window lasts.
 *
 * The limits are read out of the configuration on each request rather than
 * captured when the guard is built, so an operator changing one and a test
 * suite booting with another both get what they asked for.
 */
export type RateLimitOptions = {
  /**
   * The whole identity of one budget, appended to `ratelimit:` (which the
   * client's own `keyPrefix` puts under the installation's namespace).
   *
   * It has to namespace itself: two budgets that produced the same string would
   * share one counter, and spending one would lock the other out. The auth
   * budget names its handler and its caller's address; delivery names the key.
   */
  keyOf: (req: Request, context: ExecutionContext) => string
  limit: (config: AppConfig) => number
  windowMs: (config: AppConfig) => number
}

/**
 * The default budget: one address, one auth handler.
 *
 * Per handler, so exhausting the login budget does not also lock the person out
 * of registering. **Per-address accounting depends on `TRUST_PROXY`.** Express
 * derives `req.ip` from that setting; left at 0 behind a load balancer, every
 * caller arrives as the proxy's address and the limit becomes one shared global
 * budget.
 */
const AUTH_BUDGET: RateLimitOptions = {
  keyOf: (req, context) =>
    `${context.getClass().name}.${context.getHandler().name}:${req.ip ?? 'unknown'}`,
  limit: (config) => config.authRateLimit,
  windowMs: (config) => config.authRateLimitWindowMs,
}

/** What a caller over the line is told. One message for every budget. */
const TOO_MANY = 'Too many attempts. Try again in a minute.'

/**
 * A fixed-window counter, held in Redis, against whatever `options` names.
 *
 * Redis rather than process memory because sessions already live there and the
 * API is meant to scale to several replicas: an in-process counter would give
 * an attacker one full allowance per pod.
 *
 * Applied with `@UseGuards` on the handlers that need it — never globally — so
 * no other route can be slowed down by a mistake here.
 *
 * **It fails closed.** If the counter cannot be read — Redis unreachable, the
 * key holding the wrong type, an aborted `MULTI` — the request is refused with
 * 503 and the reason is logged, rather than waved through. Failing open would
 * turn any pressure on Redis into an open door on exactly the endpoints worth
 * attacking, and none of them can do its job without Redis anyway: a login that
 * got past this guard could not mint a session, and a delivery read that got
 * past it would find no cache to read.
 *
 * Used bare, it is the auth budget. `RateLimitGuard.with(...)` builds a guard
 * over the same counter with a different budget — which is what keeps the
 * fail-closed behaviour above from being reimplemented, slightly differently,
 * for every surface that needs a limit.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name)

  /** Overridden by the subclass `with` builds. */
  protected readonly options: RateLimitOptions = AUTH_BUDGET

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService,
  ) {}

  /**
   * A guard counting against `options`, ready for `@UseGuards` — and for the
   * `providers` of the module whose controller uses it, since Nest builds it
   * like any other injectable.
   */
  static with(options: RateLimitOptions): Type<CanActivate> {
    // No constructor of its own, on purpose: `Reflect.getMetadata` walks the
    // prototype chain, so Nest resolves the parent's dependencies for it.
    @Injectable()
    class ConfiguredRateLimitGuard extends RateLimitGuard {
      protected readonly options = options
    }
    return ConfiguredRateLimitGuard
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const config = this.config.get()
    const req = context.switchToHttp().getRequest<Request>()
    const key = `ratelimit:${this.options.keyOf(req, context)}`

    const windowMs = this.options.windowMs(config)
    const hits = await this.count(key, windowMs)
    if (hits > this.options.limit(config)) {
      // Seconds until the window can have rolled over: what a client that
      // honours the header waits, and what a dashboard shows in its sentence.
      context
        .switchToHttp()
        .getResponse<Response>()
        .setHeader('Retry-After', String(Math.ceil(windowMs / 1000)))
      throw new HttpException(
        { error: 'rate_limited', message: TOO_MANY },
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
