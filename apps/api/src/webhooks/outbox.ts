import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Model, Types } from 'mongoose'
import { newUlid } from '../common/ulid'
import { MAX_ATTEMPTS } from './backoff'
import type { SubscribableEvent } from './events'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { WebhookWakeup } from './wakeup'

/** What a producer knows: which project, which environment (or none), what happened. */
export type EnqueueInput = {
  projectId: Types.ObjectId
  /** `null` for a project-wide event, which reaches every subscription that lists the type. */
  envId: Types.ObjectId | null
  type: SubscribableEvent
  /** The transaction's `now` — the one instant a batch shares. */
  occurredAt: Date
  data: unknown
}

/** The fields the matcher reads; a lean row or a document both satisfy it. */
export type MatchableSubscription = {
  _id: Types.ObjectId
  events: readonly string[]
  envIds: Types.ObjectId[] | null
  active: boolean
}

/**
 * The rule of §5, as one pure function: active, lists the type, and either
 * filters nothing, or lists the row's environment, or the row has none.
 */
export function matchingSubscriptions<T extends MatchableSubscription>(
  subscriptions: T[],
  type: SubscribableEvent,
  envId: Types.ObjectId | null,
): T[] {
  return subscriptions.filter(
    (subscription) =>
      subscription.active &&
      subscription.events.includes(type) &&
      // `== null`, not `=== null`: a row written before the field existed has
      // no `envIds` at all, and a producer's transaction must not throw on it.
      (subscription.envIds == null ||
        envId === null ||
        subscription.envIds.some((id) => id.equals(envId))),
  )
}

/**
 * Where every producer writes (§5).
 *
 * `enqueue` runs in the caller's session, after the caller's last write, so a
 * committed change has its rows and an aborted one has none. It reads the
 * project's active subscriptions — at most twenty, one indexed query — and
 * inserts a pending row per match. No match, no write: a project without
 * webhooks pays one small read per publish. The producer does not learn
 * whether anything was written, and does not care; after its commit it calls
 * `wake()`, which is the worker's nudge by another name.
 */
@Injectable()
export class WebhooksOutbox {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    private readonly wakeup: WebhookWakeup,
  ) {}

  async enqueue(session: ClientSession, input: EnqueueInput): Promise<number> {
    const candidates = await this.subscriptions
      .find({ projectId: input.projectId, active: true })
      .select({ events: 1, envIds: 1, active: 1 })
      .session(session)
      .lean<MatchableSubscription[]>()
      .exec()
    const matched = matchingSubscriptions(candidates, input.type, input.envId)
    if (matched.length === 0) return 0

    await this.deliveries.insertMany(
      matched.map((subscription) => ({
        _id: newUlid(input.occurredAt.getTime()),
        projectId: input.projectId,
        subscriptionId: subscription._id,
        event: input.type,
        envId: input.envId,
        payload: { occurredAt: input.occurredAt, data: input.data },
        status: 'pending',
        attempts: 0,
        maxAttempts: MAX_ATTEMPTS,
        nextAttemptAt: input.occurredAt,
        lockedUntil: null,
        lastCode: null,
        lastError: null,
        lastAttemptAt: null,
        response: null,
        log: [],
        redeliveredFrom: null,
        createdAt: input.occurredAt,
        completedAt: null,
      })),
      { session },
    )
    return matched.length
  }

  /** After the commit, beside the `emitAsync` calls: poll now rather than at the next tick. */
  wake(): void {
    this.wakeup.wake()
  }
}
