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
   * Liveness answers 200 for as long as the process is running — during a
   * shutdown included.
   *
   * The two probes ask different questions and an orchestrator acts on them
   * differently. Liveness asks "is this process wedged?", and a failure is a
   * *restart*: answering 503 here while draining would have the kubelet kill
   * the container in the middle of the requests it is politely finishing. It
   * also touches no dependency, for the same reason — a pod whose Redis is
   * briefly unreachable should stop taking traffic, not be killed.
   *
   * Draining is reported by `/readyz` below, which is the probe that takes the
   * pod out of the Service's endpoints.
   */
  @Get('healthz')
  @ApiRoute({
    id: 'health.live',
    summary: 'Liveness probe',
    description:
      'Answers as long as the process is running, a graceful shutdown included: ' +
      'a failure here means "restart this container", which is the wrong answer ' +
      'for a pod that is draining on purpose. It deliberately touches no ' +
      'dependency either — a pod whose Redis is briefly unreachable should stop ' +
      'taking traffic, not be killed and restarted. Use `/readyz` to decide ' +
      'whether to send traffic.',
    auth: [],
    status: 200,
    response: view('Liveness'),
    responseDescription: 'The process is up.',
  })
  liveness() {
    return { status: 'ok' }
  }

  /**
   * Readiness is the probe that decides whether traffic arrives, so it is the
   * one a shutdown has to fail — and it fails first, before anything is closed,
   * so the pod leaves the Service's endpoints while it can still answer.
   */
  @Get('readyz')
  @ApiRoute({
    id: 'health.ready',
    summary: 'Readiness probe',
    description:
      'Whether this instance should be sent traffic. It answers 503 in two ' +
      'cases: a dependency is unreachable, or a graceful shutdown has begun — ' +
      'the second as soon as the signal arrives, so the pod leaves the load ' +
      'balancer’s rotation while it is still finishing the requests it has.',
    auth: [],
    status: 200,
    response: view('Readiness'),
    responseDescription: 'Every dependency is up and the process is taking traffic.',
    extraResponses: [
      {
        status: 503,
        description:
          'Stop routing traffic here: either a dependency is unreachable ' +
          '(`degraded`) or this instance is shutting down (`shutting_down`).',
        response: view('Readiness'),
      },
    ],
  })
  async readiness(@Res() res: Response) {
    // Checked before the dependencies are, and answered without dialling
    // either of them: during a drain both are usually still up, so asking
    // would produce a 200 — and a probe whose answer is already decided should
    // not be waiting on a socket that is about to be closed. The two fields
    // are read from the clients' own state instead, which costs nothing.
    if (this.shutdown.isShuttingDown()) {
      res.status(503).json({
        status: 'shutting_down',
        mongo: this.mongo.readyState === 1 ? 'up' : 'down',
        redis: this.redis.status === 'ready' ? 'up' : 'down',
      })
      return
    }

    const mongo = this.mongo.readyState === 1 ? 'up' : 'down'
    const redis = await this.redis
      .ping()
      .then(() => 'up' as const)
      .catch(() => 'down' as const)
    const ok = mongo === 'up' && redis === 'up'
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mongo, redis })
  }
}
