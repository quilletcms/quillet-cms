import {
  Injectable,
  Logger,
  type INestApplication,
  type OnApplicationShutdown,
} from '@nestjs/common'
import type { RequestHandler } from 'express'
import type { Server } from 'node:http'
import { ConfigService } from '../config/config.module'

/** The signals an orchestrator sends when it wants this instance to stop. */
const GRACEFUL_SIGNALS = ['SIGTERM', 'SIGINT'] as const

/**
 * What a graceful stop consists of, and how much of it has happened.
 *
 * A container that exits the moment it is asked to drops whatever it was
 * serving: the load balancer is still sending it traffic, because a load
 * balancer learns an instance is gone by asking it, and the requests already
 * being handled are cut off mid-answer. So the order matters, and it is:
 *
 *  1. Fail the *readiness* probe, so the balancer stops choosing this instance.
 *     Readiness rather than liveness: liveness is the probe whose failure means
 *     "restart this container", which is the opposite of what a pod draining on
 *     purpose wants. `/healthz` keeps answering 200 throughout.
 *  2. Stop accepting new connections, so nothing new arrives behind its back.
 *  3. Wait for the requests already in flight — but not forever.
 *  4. Only then close Mongo and Redis, which is what `app.close()` does.
 *
 * Step 4 is why this cannot live in an `onModuleDestroy` hook: Nest's
 * `close()` runs every module's destroy hook *first* and closes the HTTP
 * server after, so a drain implemented there would be waiting on requests
 * whose database connection had already been taken away. The signal handler
 * below therefore drains and only then calls `close()`.
 */
@Injectable()
export class ShutdownService implements OnApplicationShutdown {
  private readonly logger = new Logger('Shutdown')
  private server: Server | undefined
  private shuttingDown = false
  private inFlight = 0
  /** Resolves the drain below, set only while something is being waited for. */
  private drained: (() => void) | undefined
  /** The one drain, so a second signal joins it rather than starting another. */
  private draining: Promise<void> | undefined

  constructor(private readonly config: ConfigService) {}

  /** Whether this instance has been asked to stop. Read by `/readyz`. */
  isShuttingDown(): boolean {
    return this.shuttingDown
  }

  /**
   * The server to stop listening on.
   *
   * Passed in rather than injected: the HTTP server belongs to the application,
   * not to the module graph, and `configureApp` is where the two meet.
   */
  attach(server: Server): void {
    this.server = server
  }

  /**
   * Counts a request for as long as it is being answered.
   *
   * `close` rather than `finish`, because it fires for an aborted request too —
   * a client that hangs up must not leave the drain waiting on it forever.
   */
  track(): RequestHandler {
    return (_req, res, next) => {
      this.inFlight += 1
      res.on('close', () => {
        this.inFlight -= 1
        if (this.inFlight === 0) this.drained?.()
      })
      next()
    }
  }

  /**
   * Steps 1 to 3. Idempotent: the second `SIGTERM` — or the `SIGINT` a
   * terminal sends after it — waits on the drain already running.
   */
  beginShutdown(signal?: string): Promise<void> {
    if (this.draining) return this.draining
    this.shuttingDown = true
    this.logger.log(
      `Shutdown started${signal ? ` on ${signal}` : ''}: /readyz now answers 503, ` +
        `${this.inFlight} request(s) in flight`,
    )
    this.draining = this.drain()
    return this.draining
  }

  /** Step 4's log line: emitted after Nest has closed Mongo and Redis. */
  onApplicationShutdown(signal?: string) {
    this.logger.log(`Shutdown complete${signal ? ` on ${signal}` : ''}: dependencies closed`)
  }

  private async drain(): Promise<void> {
    this.stopAccepting()

    const graceMs = this.config.get().shutdownGraceMs
    const started = Date.now()
    const finished = await this.waitForInFlight(graceMs)
    const elapsed = Date.now() - started

    if (finished) {
      this.logger.log(`Drained: every in-flight request finished after ${elapsed}ms`)
    } else {
      this.logger.warn(
        `Drain timed out: ${this.inFlight} request(s) still in flight after ${graceMs}ms, ` +
          'closing anyway',
      )
    }
  }

  private stopAccepting(): void {
    if (!this.server) {
      this.logger.log('No HTTP server attached, so nothing to stop accepting on')
      return
    }
    // `close()` stops the listener and resolves once every connection has
    // ended; an idle keep-alive socket would hold that open indefinitely, so it
    // is dropped explicitly. Not awaited — the drain below is the wait, and it
    // is the one with a bound on it.
    this.server.close()
    this.server.closeIdleConnections()
    this.logger.log('Stopped accepting new connections')
  }

  private waitForInFlight(graceMs: number): Promise<boolean> {
    if (this.inFlight === 0) return Promise.resolve(true)

    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.drained = undefined
        resolve(false)
      }, graceMs)
      // The in-flight sockets are what keep the loop alive while we wait, so
      // this timer never needs to — and unreferenced it cannot outlive the
      // wait it bounds, which is what keeps jest from reporting a stray handle.
      timer.unref()
      this.drained = () => {
        clearTimeout(timer)
        this.drained = undefined
        resolve(true)
      }
    })
  }
}

/**
 * Wires `SIGTERM` and `SIGINT` to the sequence above.
 *
 * `once`, so a second signal cannot start a second teardown; anything that
 * arrives while the first is running joins it through `beginShutdown`.
 * `process.exit` at the end rather than letting the loop empty on its own,
 * because a single leaked handle anywhere in the dependency tree would turn a
 * clean stop into a hang the orchestrator has to `SIGKILL`.
 */
export function installSignalHandlers(app: INestApplication): void {
  const shutdown = app.get(ShutdownService)

  for (const signal of GRACEFUL_SIGNALS) {
    process.once(signal, () => {
      void (async () => {
        await shutdown.beginShutdown(signal)
        // Closes the HTTP server, then Mongo and Redis, then fires
        // `onApplicationShutdown` above.
        await app.close()
        process.exit(0)
      })()
    })
  }
}
