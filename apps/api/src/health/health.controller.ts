import { Controller, Get, Inject, Res } from '@nestjs/common'
import { InjectConnection } from '@nestjs/mongoose'
import type { Response } from 'express'
import type Redis from 'ioredis'
import type { Connection } from 'mongoose'
import { REDIS } from '../db/redis.module'

@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /**
   * Liveness deliberately does not touch dependencies: a pod whose Redis is
   * briefly unreachable should stop taking traffic, not be killed and restarted.
   */
  @Get('healthz')
  liveness() {
    return { status: 'ok' }
  }

  @Get('readyz')
  async readiness(@Res() res: Response) {
    const mongo = this.mongo.readyState === 1 ? 'up' : 'down'
    const redis = await this.redis
      .ping()
      .then(() => 'up' as const)
      .catch(() => 'down' as const)
    const ok = mongo === 'up' && redis === 'up'
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mongo, redis })
  }
}
