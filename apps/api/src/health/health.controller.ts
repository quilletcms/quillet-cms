import { Controller, Get, Inject, Res } from '@nestjs/common'
import { InjectConnection } from '@nestjs/mongoose'
import type { Response } from 'express'
import type Redis from 'ioredis'
import type { Connection } from 'mongoose'
import { ShutdownService } from '../app/lifecycle'
import { REDIS } from '../db/redis.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'

@Controller()
@ApiResource('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly shutdown: ShutdownService,
  ) {}

  /**
   * Liveness deliberately does not touch dependencies: a pod whose Redis is
   * briefly unreachable should stop taking traffic, not be killed and restarted.
   *
   * It does fail the moment a termination signal arrives, and that is the whole
   * point of a graceful shutdown: the load balancer learns this instance is
   * going away by asking it, so it has to be told before the connections it is
   * still serving are closed.
   */
  @Get('healthz')
  @ApiRoute({
    id: 'health.live',
    summary: 'Liveness probe',
    description:
      'Answers as long as the process is taking traffic. It deliberately touches ' +
      'no dependency: a pod whose Redis is briefly unreachable should stop taking ' +
      'traffic, not be killed and restarted. Once a termination signal has ' +
      'arrived it answers 503 while the requests already in flight finish, so a ' +
      'load balancer takes this instance out of rotation before it goes away.',
    auth: [],
    status: 200,
    response: view('Liveness'),
    responseDescription: 'The process is up and taking traffic.',
    extraResponses: [
      {
        status: 503,
        description: 'A shutdown has begun. Stop routing traffic here.',
        response: view('Liveness'),
      },
    ],
  })
  liveness(@Res() res: Response) {
    const draining = this.shutdown.isShuttingDown()
    res.status(draining ? 503 : 200).json({ status: draining ? 'shutting_down' : 'ok' })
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
