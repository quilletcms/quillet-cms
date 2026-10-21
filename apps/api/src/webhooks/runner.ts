import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import type { Model } from 'mongoose'
import { countHit } from '../common/rate-limit.counter'
import { ConfigService } from '../config/config.module'
import { REDIS } from '../db/redis.module'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { apiVersion } from '../openapi/workspace'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { nextAttemptAt } from './backoff'
import { Clock } from './clock'
import { WebhookDeliverer, type AttemptResult } from './deliverer'
import { serialiseEnvelope } from './envelope'
import { PING_EVENT } from './events'
import {
  WebhookDelivery,
  type DeliveryLogEntry,
  type WebhookDeliveryDocument,
} from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox, SecretBoxError } from './secret-box'
import { signatureHeader, unixSeconds } from './signing'

/** Failed attempts, across deliveries, at which a subscription is paused (§6.5). */
export const PAUSE_AFTER = 20
/** How long a claim holds a row: well past the request timeout (§3.2). */
export const CLAIM_LOCK_MS = 60_000
/** The per-subscription cap's window (§7.3). */
const RATE_CAP_WINDOW_MS = 60_000
/** Failing closed, for the worker, means deferred by this much — not sent uncounted. */
const RATE_CAP_UNAVAILABLE_DEFER_MS = 5_000

export const CANCELLED_DELETED = 'Cancelled: the subscription was deleted.'
export const CANCELLED_OFF = 'Cancelled: the subscription was turned off.'
export const CANCELLED_PAUSED = 'Cancelled: the subscription was paused.'
export const CANCELLED_ENVIRONMENT = 'Cancelled: the environment was deleted.'
export const CANCELLED_SECRET = "Cancelled: the webhook's secret could not be read."

export const pausedReason = (lastError: string): string =>
  `Paused after ${PAUSE_AFTER} consecutive failed deliveries; the last was: ${lastError}`

export type RunOutcome = 'delivered' | 'failed' | 'deferred' | 'cancelled' | 'abandoned'

/**
 * One attempt on a claimed row, start to finish (§6.3), and the pause (§6.5).
 *
 * Shared by the worker and by the test route, which delivers a `ping`
 * synchronously through exactly this code — guard, sign, timeout, excerpt —
 * so "does this work?" is answered by the thing that will do the work.
 *
 * Nothing thrown reaches the caller: a Mongo error writing the outcome is
 * logged with the delivery id and the row is left `delivering` for its lock
 * to expire, which re-runs the attempt. That is a duplicate a consumer's
 * `id` dedup absorbs, and it beats a row nobody ever finishes.
 */
@Injectable()
export class DeliveryRunner {
  private readonly logger = new Logger(DeliveryRunner.name)
  /** `apps/api/package.json`'s version, read once at boot — `quillet/1.0.0` for the first release. */
  private readonly userAgent = `quillet/${apiVersion()}`

  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly box: SecretBox,
    private readonly deliverer: WebhookDeliverer,
    private readonly config: ConfigService,
    private readonly clock: Clock,
  ) {}

  /** `row` has been claimed: `delivering`, `attempts` already counting this one. */
  async run(row: WebhookDeliveryDocument): Promise<RunOutcome> {
    try {
      return await this.attempt(row)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(
        `Delivery ${row._id} attempt ${row.attempts} could not be recorded: ${reason}`,
      )
      return 'abandoned'
    }
  }

  private async attempt(row: WebhookDeliveryDocument): Promise<RunOutcome> {
    const now = this.clock.now()

    // 1. The subscription, as it is now — deleted or off since the row was written is the race this closes.
    const subscription = await this.subscriptions.findById(row.subscriptionId).exec()
    if (!subscription) return this.cancel(row, CANCELLED_DELETED, now)
    if (!subscription.active) {
      return this.cancel(row, subscription.pausedAt ? CANCELLED_PAUSED : CANCELLED_OFF, now)
    }

    // 2. The per-subscription cap. Over it: back to pending at the end of the
    // window, the attempt un-counted. A ping is bounded by its own route's
    // guard and is an owner waiting at a button, so it is not deferred.
    if (row.event !== PING_EVENT) {
      const wait = await this.overCap(subscription._id.toString())
      if (wait !== null) {
        await this.defer(row, new Date(now.getTime() + wait))
        return 'deferred'
      }
    }

    // 3. The body: the stored payload plus what only the row knows, signed
    // with the current secret and, inside its 24 hours, the previous one.
    const project = await this.projects
      .findById(row.projectId)
      .select({ slug: 1 })
      .lean<{ slug: string } | null>()
      .exec()
    if (!project) return this.cancel(row, CANCELLED_DELETED, now)
    let env: string | null = null
    if (row.envId) {
      const environment = await this.environments
        .findById(row.envId)
        .select({ key: 1 })
        .lean<{ key: string } | null>()
        .exec()
      if (!environment) return this.cancel(row, CANCELLED_ENVIRONMENT, now)
      env = environment.key
    }
    const body = serialiseEnvelope({
      id: row._id,
      type: row.event,
      project: project.slug,
      env,
      occurredAt: row.payload.occurredAt.toISOString(),
      attempt: row.attempts,
      data: row.payload.data,
    })
    const aad = subscription._id.toString()
    const previousLive =
      subscription.previousSecretEnc !== null &&
      subscription.previousSecretExpiresAt !== null &&
      subscription.previousSecretExpiresAt.getTime() > now.getTime()
    let secrets: string[]
    try {
      secrets = [this.box.open(subscription.secretEnc, aad)]
      if (previousLive && subscription.previousSecretEnc) {
        secrets.push(this.box.open(subscription.previousSecretEnc, aad))
      }
    } catch (err) {
      // A ciphertext that will not open under this deployment's
      // `WEBHOOK_SECRET_KEY` — a lost or swapped key, a row copied between
      // installations. Retrying it six times changes nothing and abandoning it
      // leaves a row nobody finishes, so it is cancelled with a sentence that
      // says what the owner has to do: rotate. Nothing is sent, because an
      // unsigned request is worse than none.
      if (!(err instanceof SecretBoxError)) throw err
      // Ids only: §7.5, and a decryption failure is the one place a message
      // could tempt someone into logging the ciphertext.
      this.logger.warn(
        `Delivery ${row._id} cancelled: subscription ${row.subscriptionId}'s secret could not be read`,
      )
      return this.cancelWithLog(row, CANCELLED_SECRET, this.clock.now())
    }
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'user-agent': this.userAgent,
      'quillet-event': row.event,
      'quillet-delivery': row._id,
      'quillet-signature': signatureHeader(secrets, unixSeconds(now), body),
    }

    // 4–6.
    const result = await this.deliverer.send({ url: subscription.url, headers, body })

    // 7. The row, then the subscription, then — at twenty — the pause.
    const finishedAt = this.clock.now()
    const delivered = result.outcome === 'delivered'
    const next = delivered ? null : nextAttemptAt(row.attempts, row.maxAttempts, finishedAt)
    const terminal = delivered || next === null
    const entry: DeliveryLogEntry = {
      at: finishedAt,
      code: result.code,
      error: result.error,
      durationMs: result.durationMs,
    }
    // Conditional on `delivering`: a row cancelled while this attempt was in flight stays cancelled.
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        {
          $set: {
            status: delivered ? 'delivered' : next ? 'pending' : 'failed',
            nextAttemptAt: next,
            lockedUntil: null,
            lastCode: result.code,
            lastError: result.error,
            response: result.response,
            completedAt: terminal ? finishedAt : null,
          },
          $push: { log: entry },
        },
      )
      .exec()

    const isPing = row.event === PING_EVENT
    const clearPrevious = subscription.previousSecretEnc !== null && !previousLive
    const updated = await this.subscriptions
      .findOneAndUpdate(
        { _id: subscription._id },
        {
          $set: {
            lastDeliveryAt: finishedAt,
            lastStatus: delivered ? 'delivered' : 'failed',
            lastCode: result.code,
            ...(clearPrevious ? { previousSecretEnc: null, previousSecretExpiresAt: null } : {}),
            // A ping is the owner testing, not the world failing: it moves neither way.
            ...(delivered && !isPing ? { consecutiveFailures: 0 } : {}),
          },
          ...(!delivered && !isPing ? { $inc: { consecutiveFailures: 1 } } : {}),
        },
        { returnDocument: 'after' },
      )
      .exec()

    this.report(row, result)
    // `>=`, not `===`: a counter can pass twenty without landing on it — an
    // owner who resumed a subscription without clearing it, a row written
    // before this code, two attempts incrementing side by side. `pause()`
    // filters on `active: true`, so reaching it twice still pauses once.
    if (!delivered && !isPing && updated && updated.consecutiveFailures >= PAUSE_AFTER) {
      await this.pause(updated, result.error ?? '', finishedAt)
    }
    return delivered ? 'delivered' : 'failed'
  }

  /** Over the cap: how long to wait, or `null` when the delivery may go now. */
  private async overCap(subscriptionId: string): Promise<number | null> {
    const limit = this.config.get().webhooks.rateLimit
    try {
      // `ratelimit:` as the guard spells it, and nothing more: the client's
      // own `keyPrefix` is what puts it under the installation's namespace.
      const { hits, resetInMs } = await countHit(
        this.redis,
        `ratelimit:webhook:${subscriptionId}`,
        RATE_CAP_WINDOW_MS,
      )
      return hits > limit ? resetInMs : null
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.warn(`Rate cap counter unavailable for subscription ${subscriptionId}: ${reason}`)
      return RATE_CAP_UNAVAILABLE_DEFER_MS
    }
  }

  private async defer(row: WebhookDeliveryDocument, until: Date): Promise<void> {
    // Not a failure, not logged, and not an attempt: the claim's increment is
    // undone, and so is the `lastAttemptAt` it stamped — a row that was never
    // attempted must not say it was, least of all in the sheet. Back to when
    // the last real attempt ended, which is the last log entry, or to `null`
    // when there has not been one.
    const previous = row.log.at(-1)?.at ?? null
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        {
          $set: {
            status: 'pending',
            nextAttemptAt: until,
            lockedUntil: null,
            lastAttemptAt: previous,
          },
          $inc: { attempts: -1 },
        },
      )
      .exec()
  }

  /**
   * A cancellation the log records, because nobody else will: the §6.3
   * cancellations are all a race against a state the dashboard already shows,
   * while this one is a configuration fault, and the sheet is where an owner
   * reads it. No `code`, no `response`: no request was made.
   */
  private async cancelWithLog(
    row: WebhookDeliveryDocument,
    sentence: string,
    now: Date,
  ): Promise<RunOutcome> {
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        {
          $set: {
            status: 'failed',
            lastError: sentence,
            nextAttemptAt: null,
            lockedUntil: null,
            completedAt: now,
          },
          $push: { log: { at: now, code: null, error: sentence, durationMs: 0 } },
        },
      )
      .exec()
    return 'cancelled'
  }

  private async cancel(
    row: WebhookDeliveryDocument,
    sentence: string,
    now: Date,
  ): Promise<RunOutcome> {
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        {
          $set: {
            status: 'failed',
            lastError: sentence,
            nextAttemptAt: null,
            lockedUntil: null,
            completedAt: now,
          },
        },
      )
      .exec()
    return 'cancelled'
  }

  /**
   * The pause (§6.5): off, with the reason, and every waiting row of the
   * subscription cancelled — a paused endpoint is a dead one, and a queue of
   * retries against it would keep the dashboard's status moving for a
   * subscription that is off. `active: true` in the filter, so two attempts
   * reaching twenty at once pause it once.
   */
  private async pause(
    subscription: WebhookSubscriptionDocument,
    lastError: string,
    now: Date,
  ): Promise<void> {
    const paused = await this.subscriptions
      .updateOne(
        { _id: subscription._id, active: true },
        { $set: { active: false, pausedAt: now, pausedReason: pausedReason(lastError) } },
      )
      .exec()
    if (paused.modifiedCount === 0) return
    await this.deliveries
      .updateMany(
        { subscriptionId: subscription._id, status: { $in: ['pending', 'delivering'] } },
        {
          $set: {
            status: 'failed',
            lastError: CANCELLED_PAUSED,
            nextAttemptAt: null,
            lockedUntil: null,
            completedAt: now,
          },
        },
      )
      .exec()
    this.logger.warn(
      `Subscription ${subscription._id} paused after ${PAUSE_AFTER} consecutive failed deliveries`,
    )
  }

  /**
   * §7.5: the delivery id, the subscription id, the event, the attempt, the
   * status code or the error class, and the duration. Never the URL, the
   * body, the secret, the signature or the response.
   *
   * `AttemptResult.detail` is deliberately *not* here, though §6.4 offers it:
   * it is the underlying error's message, and undici writes the address it
   * was dialling into that message — `connect ECONNREFUSED 127.0.0.1:54321`,
   * or the host a `BlockedAddressError` names. That is the endpoint's URL by
   * another route, which is exactly what this line may not carry. What a
   * person needs from it is the §6.4 sentence, and that is on the row, in
   * `lastError` and in the log entry the dashboard shows them.
   */
  private report(row: WebhookDeliveryDocument, result: AttemptResult): void {
    const line =
      `Delivery ${row._id} (${row.event}) for subscription ${row.subscriptionId} ` +
      `attempt ${row.attempts}/${row.maxAttempts}: ` +
      (result.outcome === 'delivered' ? `delivered ${result.code}` : `failed ${result.failure}`) +
      ` in ${result.durationMs}ms`
    if (result.outcome === 'delivered') this.logger.log(line)
    else this.logger.warn(line)
  }
}
