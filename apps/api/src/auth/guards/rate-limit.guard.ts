import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'
import type Redis from 'ioredis'
import { REDIS } from '../../db/redis.module'
import { AUTH_RATE_LIMIT, AUTH_RATE_LIMIT_WINDOW_MS } from '../rate-limit'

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
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const route = `${context.getClass().name}.${context.getHandler().name}`
    const key = `q:ratelimit:${route}:${req.ip ?? 'unknown'}`

    // One round trip, and the `NX` keeps the window anchored to the first hit:
    // a plain `pexpire` would let a steady stream of requests push the deadline
    // out forever and never reset the count. (`PEXPIRE ... NX` needs Redis 7.)
    const result = await this.redis
      .multi()
      .incr(key)
      .pexpire(key, AUTH_RATE_LIMIT_WINDOW_MS, 'NX')
      .exec()
    const hits = Number(result?.[0]?.[1] ?? 0)

    if (hits > AUTH_RATE_LIMIT) {
      throw new HttpException(
        { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
    return true
  }
}
