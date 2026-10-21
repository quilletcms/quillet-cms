import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { Clock } from './clock'
import { LeaderLease } from './lease'
import { CLAIM_LOCK_MS, DeliveryRunner } from './runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import { WebhookWakeup } from './wakeup'

/** How long a tick sleeps when nothing wakes it (§6.1). */
export const POLL_MS = 1_000
/** In-flight deliveries per process. Past it, due rows wait for the next claim. */
export const CONCURRENCY = 8

/**
 * The loop (§6.1): sleep until the earlier of the poll interval or a
 * `wake()`, try to become the leader, and while leader claim and deliver
 * until nothing is due.
 *
 * Started in `onApplicationBootstrap` and stopped in `onModuleDestroy` — the
 * first hook `app.close()` runs, so the lease is released and the in-flight
 * attempts have finished before Mongo and Redis close in
 * `onApplicationShutdown`. Nest destroys dependents before their dependencies
 * (a higher hierarchy level first), so this hook runs before the http client's
 * `undici.Agent` closes and an attempt in flight still has its socket.
 * `WEBHOOK_WORKER=0` leaves it unstarted, which is what the suites set so they
 * can drive delivery by hand through `runOnce`.
 */
@Injectable()
export class WebhookWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WebhookWorker.name)
  private running = false
  /** Set by `stop()`: the claim loop takes nothing new once it is true. */
  private stopping = false
  private loop: Promise<void> | null = null

  constructor(
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    private readonly runner: DeliveryRunner,
    private readonly lease: LeaderLease,
    private readonly wakeup: WebhookWakeup,
    private readonly clock: Clock,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get().webhooks.worker) {
      this.logger.log('webhooks.worker.disabled: WEBHOOK_WORKER=0, this process delivers nothing')
      return
    }
    this.start()
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }

  get isRunning(): boolean {
    return this.running
  }

  start(): void {
    if (this.running) return
    this.stopping = false
    this.running = true
    this.loop = this.run()
  }

  /**
   * Stops claiming, lets the attempts already in flight finish, then hands the
   * lease over.
   *
   * Not "finishes the pass": a pass runs until nothing is due, and a backlog of
   * a thousand rows would hold a shutdown open for as long as it took to
   * deliver them. The rows this pass never claimed stay `pending` and are the
   * next leader's — which is what the claim was built for. The attempts already
   * sent are awaited rather than abandoned, because a response that arrives
   * after the process has stopped writing is a delivery nobody recorded.
   */
  async stop(): Promise<void> {
    this.stopping = true
    this.running = false
    this.wakeup.wake()
    await this.loop
    this.loop = null
    await this.lease.release()
  }

  /** The producer's nudge: poll now rather than at the next tick. */
  wake(): void {
    this.wakeup.wake()
  }

  private async run(): Promise<void> {
    while (this.running) {
      await this.wakeup.waitFor(POLL_MS)
      if (!this.running) break
      try {
        if (!(await this.lease.tryLead(Date.now()))) continue
        await this.runOnce()
      } catch (err) {
        // A tick that fails — Redis away, Mongo away — is the next tick's problem.
        const reason = err instanceof Error ? err.message : String(err)
        this.logger.error(`Webhook worker tick failed: ${reason}`)
      }
    }
  }

  /**
   * One leader-free pass: resolve what a crash left behind, then claim and
   * deliver until nothing is due, at most eight in flight, and answer how
   * many rows finished — delivered, failed, cancelled or abandoned past its
   * last attempt; a deferral is not finishing. The suites call this directly.
   *
   * A pass that `stop()` interrupts claims nothing further and waits out what
   * is in flight; the pass itself is not conditional on the flag, so a suite
   * that never stops the worker sees exactly the loop above.
   */
  async runOnce(): Promise<number> {
    const inFlight = new Set<Promise<void>>()
    let finished = await this.retire()
    for (;;) {
      if (this.stopping) break
      if (inFlight.size >= CONCURRENCY) {
        await Promise.race(inFlight)
        continue
      }
      const row = await this.claim()
      if (!row) break
      const task: Promise<void> = this.runner
        .run(row)
        .then((outcome) => {
          if (outcome === 'delivered' || outcome === 'failed' || outcome === 'cancelled') {
            finished += 1
          }
        })
        .finally(() => inFlight.delete(task))
      inFlight.add(task)
    }
    await Promise.all(inFlight)
    return finished
  }

  /**
   * A row a crashed worker left on its *last* attempt, resolved rather than
   * re-claimed.
   *
   * Its attempt was counted at claim time, so re-claiming it would send a
   * seventh of six — the one place the schedule could be exceeded, and a
   * consumer counts attempts. Six were spent; what is unknown is whether the
   * sixth ever reached the endpoint, which is the same thing `failed` says.
   * No log entry: nothing was observed to write one about.
   */
  private async retire(): Promise<number> {
    const now = this.clock.now()
    const retired = await this.deliveries
      .updateMany(
        {
          status: 'delivering',
          lockedUntil: { $lt: now },
          $expr: { $gte: ['$attempts', '$maxAttempts'] },
        },
        { $set: { status: 'failed', nextAttemptAt: null, lockedUntil: null, completedAt: now } },
      )
      .exec()
    return retired.modifiedCount
  }

  /**
   * The Mongo claim (§6.2), which is the correctness: one atomic update per
   * row, so even two leaders cannot both send the same attempt. A
   * `delivering` row past its lock is a crashed worker's and is claimed like
   * a pending one; its attempt was counted at claim time, so a crash spends
   * one of six — and a row with none left is `retire()`'s, not this one's.
   */
  private async claim(): Promise<WebhookDeliveryDocument | null> {
    const now = this.clock.now()
    return this.deliveries
      .findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            {
              status: 'delivering',
              lockedUntil: { $lt: now },
              $expr: { $lt: ['$attempts', '$maxAttempts'] },
            },
          ],
        },
        {
          $set: {
            status: 'delivering',
            lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS),
            lastAttemptAt: now,
          },
          $inc: { attempts: 1 },
        },
        { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
      )
      .exec()
  }
}
