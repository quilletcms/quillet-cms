import { Controller, Get, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { ShutdownService } from '../src/app/lifecycle'
import { withTestApp, type TestApp } from './setup'

/** How long the slow route holds a request open. */
const SLOW_MS = 300

/**
 * A route that is still working when the signal arrives.
 *
 * Test-only, and mounted only in the test module: nothing about draining needs
 * a slow route to exist in production, and a shipped `/__test/slow` would be a
 * denial-of-service handle anybody could pull.
 */
@Controller('__test')
class SlowController {
  @Get('slow')
  async slow() {
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    return { finished: true }
  }
}

/** Starts a request now rather than when it is awaited. */
function inFlight(app: INestApplication, path: string) {
  return request(app.getHttpServer())
    .get(path)
    .then((res) => res)
}

/** Long enough for the request above to have reached the handler. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

/**
 * Draining, driven by calling `beginShutdown()` rather than by
 * `process.emit('SIGTERM')`.
 *
 * The signal is what production sees, and `main.ts` wires it to exactly this
 * call — but emitting it inside jest would run every *other* SIGTERM listener
 * in the worker as well, jest's own included, and take the worker down with it.
 * What is worth testing is the phases, and they are all here.
 */
describe('graceful shutdown', () => {
  let harness: TestApp | undefined
  let app: INestApplication
  let shutdown: ShutdownService

  beforeAll(async () => {
    harness = await withTestApp({ controllers: [SlowController] })
    app = harness.app
    shutdown = app.get(ShutdownService)
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('answers both probes normally until shutdown begins', async () => {
    expect(shutdown.isShuttingDown()).toBe(false)
    const live = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(live.body).toEqual({ status: 'ok' })
    const ready = await request(app.getHttpServer()).get('/readyz').expect(200)
    expect(ready.body).toEqual({ status: 'ok', mongo: 'up', redis: 'up' })
  })

  /**
   * The two halves of a graceful stop, in the order they matter: the request
   * already being served finishes, and readiness starts refusing so the load
   * balancer takes this instance out of rotation instead of sending more.
   *
   * Readiness, not liveness. They are different questions and an orchestrator
   * acts on them differently: readiness failing removes the pod from the
   * Service's endpoints, which is exactly what a drain wants, while liveness
   * failing tells the kubelet to *restart* the container — in the middle of the
   * requests it is politely finishing. So `/healthz` has to keep answering 200
   * the whole way through, and that is asserted here too.
   *
   * One test rather than three because the later assertions are only meaningful
   * about an instance the first part put into shutdown.
   */
  it('drains an in-flight request, fails readiness and keeps liveness up', async () => {
    const slow = inFlight(app, '/__test/slow')
    await settle()

    const drained = shutdown.beginShutdown()
    // Set immediately, not once draining is done — the flag is what `/readyz`
    // reads, and its whole purpose is to stop new traffic arriving *while* the
    // old traffic finishes.
    expect(shutdown.isShuttingDown()).toBe(true)

    // The request that was already being served is answered, not dropped.
    await expect(slow).resolves.toMatchObject({ status: 200, body: { finished: true } })
    await expect(drained).resolves.toBeUndefined()

    // Probed after the drain rather than during it, because draining calls
    // `server.close()` and a probe issued while that is still pending races
    // supertest's re-`listen`. The flag never clears, so what is asserted is
    // the same thing a load balancer would have seen the moment it was set.
    const ready = await request(app.getHttpServer()).get('/readyz').expect(503)
    expect(ready.body).toEqual({ status: 'shutting_down', mongo: 'up', redis: 'up' })

    // Still alive: a failing liveness probe would have the kubelet restart the
    // container, which is precisely what draining exists to avoid.
    const live = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(live.body).toEqual({ status: 'ok' })
  })

  it('is idempotent, so a second signal does not restart the sequence', async () => {
    await expect(shutdown.beginShutdown()).resolves.toBeUndefined()
    expect(shutdown.isShuttingDown()).toBe(true)
  })
})

describe('a shutdown that outlasts its grace period', () => {
  let harness: TestApp | undefined
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp({
      controllers: [SlowController],
      env: { SHUTDOWN_GRACE_MS: '50' },
    })
    app = harness.app
  })

  afterAll(async () => {
    await harness?.close()
  })

  /**
   * A request that will not finish must not hold the process open forever: the
   * orchestrator's own patience runs out too, and a `SIGKILL` is a worse ending
   * than a bounded one we chose.
   */
  it('gives up on the in-flight request when the grace period expires', async () => {
    const slow = inFlight(app, '/__test/slow')
    await settle()

    const started = Date.now()
    await app.get(ShutdownService).beginShutdown()
    const elapsed = Date.now() - started

    expect(elapsed).toBeLessThan(SLOW_MS - 50)
    // Abandoned, not answered — but the socket is still open, so the request
    // itself still completes rather than erroring.
    await expect(slow).resolves.toMatchObject({ status: 200 })
  })
})
