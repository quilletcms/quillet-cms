import { Controller, Get, Inject, Res } from '@nestjs/common'
import { InjectConnection } from '@nestjs/mongoose'
import type { Response } from 'express'
import type Redis from 'ioredis'
import type { Connection } from 'mongoose'
import { REDIS } from '../db/redis.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'

@Controller()
@ApiResource('health')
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
  @ApiRoute({
    id: 'health.live',
    summary: 'Liveness probe',
    description:
      'Answers as long as the process is running. It deliberately touches no ' +
      'dependency: a pod whose Redis is briefly unreachable should stop taking ' +
      'traffic, not be killed and restarted.',
    auth: [],
    status: 200,
    response: view('Liveness'),
    responseDescription: 'The process is up.',
  })
  liveness() {
    return { status: 'ok' }
  }

  @Get('readyz')
  @ApiRoute({
    id: 'health.ready',
    summary: 'Readiness probe',
    description: 'Reports whether Mongo and Redis are both reachable from this process.',
    auth: [],
    status: 200,
    response: view('Readiness'),
    responseDescription: 'Every dependency is up.',
    extraResponses: [
      {
        status: 503,
        description: 'A dependency is unreachable. Stop routing traffic here.',
        response: view('Readiness'),
      },
    ],
  })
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
