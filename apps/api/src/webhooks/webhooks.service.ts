import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { actorRef, type Actor } from '../auth/actor'
import { FieldValidationException, FORM_FIELD } from '../common/errors/field-error'
import { isUlid, newUlid } from '../common/ulid'
import { ConfigService } from '../config/config.module'
import { EnvironmentsService } from '../environments/environments.service'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { MAX_ATTEMPTS, PING_MAX_ATTEMPTS } from './backoff'
import { Clock } from './clock'
import { checkWebhookUrl } from './egress-guard'
import { PING_EVENT, PING_MESSAGE } from './events'
import { WebhookHttpClient } from './http-client'
import {
  COULD_NOT_REDELIVER,
  COULD_NOT_SAVE_WEBHOOK,
  COULD_NOT_SEND_TEST,
  NO_SUCH_DELIVERY,
  NO_SUCH_ENVIRONMENT,
  NO_SUCH_WEBHOOK,
  TOO_MANY_WEBHOOKS,
  TURN_ON_TO_REDELIVER,
  TURN_ON_TO_TEST,
  type DeliveriesQuery,
  type WebhookBody,
  type WebhookPatch,
} from './inputs'
import { CANCELLED_OFF, CLAIM_LOCK_MS, DeliveryRunner } from './runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  MAX_SUBSCRIPTIONS,
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox } from './secret-box'
import {
  toDeliveryDetailView,
  toDeliveryView,
  toWebhookView,
  type CreatedWebhookView,
  type DeliveryDetailView,
  type DeliveryPage,
  type DeliveryView,
  type WebhookView,
} from './views'
import { WebhookWakeup } from './wakeup'

/** Who is asking, for which project. Project-level: no environment. */
export type WebhookContext = { project: ProjectDocument; actor: Actor }

/** The `whsec_` prefix is for people and secret scanners, as `qs_` is; 32 bytes like a session token. */
const SECRET_BYTES = 32
const ROTATE_OVERLAP_MS = 24 * 60 * 60 * 1000
const OBJECT_ID = /^[0-9a-f]{24}$/

type Environments = { byId: Map<string, string>; byKey: Map<string, Types.ObjectId> }

@Injectable()
export class WebhooksService {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    // `deliveryRows`, not `deliveries`: the listing method below is called
    // `deliveries`, and a class cannot hold both under one name.
    @InjectModel(WebhookDelivery.name)
    private readonly deliveryRows: Model<WebhookDeliveryDocument>,
    private readonly environments: EnvironmentsService,
    private readonly box: SecretBox,
    private readonly http: WebhookHttpClient,
    private readonly runner: DeliveryRunner,
    private readonly wakeup: WebhookWakeup,
    private readonly clock: Clock,
    private readonly config: ConfigService,
  ) {}

  async list(ctx: WebhookContext): Promise<WebhookView[]> {
    const envs = await this.environmentsOf(ctx)
    const rows = await this.subscriptions
      .find({ projectId: ctx.project._id })
      .sort({ createdAt: 1 })
      .exec()
    return rows.map((row) => toWebhookView(row, envs.byId))
  }

  async create(ctx: WebhookContext, input: WebhookBody): Promise<CreatedWebhookView> {
    // Counted, not indexed: two creates racing past nineteen can both land,
    // and twenty-one webhooks is a bound overshot by one, not a corruption.
    const count = await this.subscriptions.countDocuments({ projectId: ctx.project._id }).exec()
    if (count >= MAX_SUBSCRIPTIONS) {
      throw new FieldValidationException(
        { [FORM_FIELD]: TOO_MANY_WEBHOOKS },
        COULD_NOT_SAVE_WEBHOOK,
      )
    }
    const envs = await this.environmentsOf(ctx)
    const envIds = this.resolveEnvs(envs, input.envs)
    const url = await this.checkUrl(input.url)

    // The id first, so the secret can be sealed for exactly this row.
    const id = new Types.ObjectId()
    const secret = newSecret()
    const created = await this.subscriptions.create({
      _id: id,
      projectId: ctx.project._id,
      name: input.name,
      url,
      events: input.events,
      envIds,
      active: input.active ?? true,
      secretEnc: this.box.seal(secret, id.toString()),
      createdBy: actorRef(ctx.actor),
    })
    return { ...toWebhookView(created, envs.byId), secret }
  }

  async get(ctx: WebhookContext, id: string): Promise<WebhookView> {
    const [subscription, envs] = await Promise.all([this.rowOf(ctx, id), this.environmentsOf(ctx)])
    return toWebhookView(subscription, envs.byId)
  }

  async patch(ctx: WebhookContext, id: string, input: WebhookPatch): Promise<WebhookView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    if (input.name !== undefined) subscription.name = input.name
    // The creation checks again, and nothing else: the secret stays, so a
    // consumer moving hosts does not have to redeploy it (§9.2).
    if (input.url !== undefined) subscription.url = await this.checkUrl(input.url)
    if (input.events !== undefined) subscription.events = input.events
    if (input.envs !== undefined) subscription.envIds = this.resolveEnvs(envs, input.envs)
    // An environment removed since is an id nothing matches; the next PATCH drops it (§3.1).
    else if (subscription.envIds) {
      subscription.envIds = subscription.envIds.filter((envId) => envs.byId.has(envId.toString()))
    }

    let cancel = false
    if (input.active !== undefined && input.active !== subscription.active) {
      subscription.active = input.active
      if (input.active) {
        // Resume: the pause and the counter go, and the owner redelivers what matters from the log.
        subscription.pausedAt = null
        subscription.pausedReason = null
        subscription.consecutiveFailures = 0
      } else {
        cancel = true
      }
    }
    await subscription.save()
    // "Off" means off, not "off after the queue drains" (§6.5).
    if (cancel) await this.cancelWaiting(subscription._id, CANCELLED_OFF)
    return toWebhookView(subscription, envs.byId)
  }

  /** Hard, and cascading: a deleted endpoint's log is nobody's evidence (§3.1). */
  async remove(ctx: WebhookContext, id: string): Promise<void> {
    const subscription = await this.rowOf(ctx, id)
    await this.subscriptions.deleteOne({ _id: subscription._id }).exec()
    await this.deliveryRows.deleteMany({ subscriptionId: subscription._id }).exec()
  }

  /** The old secret signs alongside the new for 24 hours; a second rotate replaces it at once (§9.4). */
  async rotate(ctx: WebhookContext, id: string): Promise<CreatedWebhookView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const secret = newSecret()
    subscription.previousSecretEnc = subscription.secretEnc
    subscription.previousSecretExpiresAt = new Date(now.getTime() + ROTATE_OVERLAP_MS)
    subscription.secretEnc = this.box.seal(secret, subscription._id.toString())
    await subscription.save()
    return { ...toWebhookView(subscription, envs.byId), secret }
  }

  /**
   * A `ping`, delivered synchronously through the same attempt code the
   * worker uses (§9.5): the row is written already claimed, run, and answered
   * as it finished. Not the worker, because an owner is waiting at a button.
   */
  async test(ctx: WebhookContext, id: string): Promise<DeliveryView> {
    const subscription = await this.rowOf(ctx, id)
    if (!subscription.active) {
      throw new FieldValidationException({ [FORM_FIELD]: TURN_ON_TO_TEST }, COULD_NOT_SEND_TEST)
    }
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const row = await this.deliveryRows.create({
      _id: newUlid(now.getTime()),
      projectId: ctx.project._id,
      subscriptionId: subscription._id,
      event: PING_EVENT,
      envId: null,
      payload: {
        occurredAt: now,
        data: {
          subscription: { id: subscription._id.toString(), name: subscription.name },
          message: PING_MESSAGE,
        },
      },
      status: 'delivering',
      attempts: 1,
      maxAttempts: PING_MAX_ATTEMPTS,
      nextAttemptAt: null,
      lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS),
      lastAttemptAt: now,
      log: [],
      createdAt: now,
    })
    await this.runner.run(row)
    const finished = await this.deliveryRows.findById(row._id).exec()
    return toDeliveryView(finished ?? row, envs.byId)
  }

  /** Newest first: keyset on `_id` descending, a ULID sorting by time (§9.6). */
  async deliveries(ctx: WebhookContext, id: string, query: DeliveriesQuery): Promise<DeliveryPage> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    const rows = await this.deliveryRows
      .find({
        subscriptionId: subscription._id,
        ...(query.status ? { status: query.status } : {}),
        ...(query.cursor ? { _id: { $lt: query.cursor } } : {}),
      })
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .exec()
    const page = rows.slice(0, query.limit)
    const last = page.at(-1)
    return {
      items: page.map((row) => toDeliveryView(row, envs.byId)),
      nextCursor: rows.length > query.limit && last ? last._id : null,
    }
  }

  async delivery(ctx: WebhookContext, id: string, deliveryId: string): Promise<DeliveryDetailView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    return toDeliveryDetailView(await this.deliveryOf(subscription, deliveryId), envs.byId)
  }

  /**
   * A new row with a new id, the original's event, environment and payload
   * (§9.6): the failed row is the record of what happened, and "attempt 7 of
   * 6" is not a sentence. Any status may be redelivered.
   */
  async redeliver(ctx: WebhookContext, id: string, deliveryId: string): Promise<DeliveryView> {
    const subscription = await this.rowOf(ctx, id)
    const original = await this.deliveryOf(subscription, deliveryId)
    if (!subscription.active) {
      throw new FieldValidationException(
        { [FORM_FIELD]: TURN_ON_TO_REDELIVER },
        COULD_NOT_REDELIVER,
      )
    }
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const row = await this.deliveryRows.create({
      _id: newUlid(now.getTime()),
      projectId: original.projectId,
      subscriptionId: original.subscriptionId,
      event: original.event,
      envId: original.envId,
      payload: original.payload,
      status: 'pending',
      attempts: 0,
      maxAttempts: original.event === PING_EVENT ? PING_MAX_ATTEMPTS : MAX_ATTEMPTS,
      nextAttemptAt: now,
      redeliveredFrom: original._id,
      log: [],
      createdAt: now,
    })
    this.wakeup.wake()
    return toDeliveryView(row, envs.byId)
  }

  /** The row, or a 404 that says nothing about whether the id exists elsewhere. */
  private async rowOf(ctx: WebhookContext, id: string): Promise<WebhookSubscriptionDocument> {
    const found = OBJECT_ID.test(id)
      ? await this.subscriptions
          .findOne({ _id: new Types.ObjectId(id), projectId: ctx.project._id })
          .exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_WEBHOOK)
    return found
  }

  /** Addressed through its subscription, so the grammar and the ownership are one query. */
  private async deliveryOf(
    subscription: WebhookSubscriptionDocument,
    deliveryId: string,
  ): Promise<WebhookDeliveryDocument> {
    const found = isUlid(deliveryId)
      ? await this.deliveryRows
          .findOne({ _id: deliveryId, subscriptionId: subscription._id })
          .exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_DELIVERY)
    return found
  }

  private async environmentsOf(ctx: WebhookContext): Promise<Environments> {
    const list = await this.environments.list(ctx.project._id.toString())
    return {
      byId: new Map(list.map((environment) => [environment._id.toString(), environment.key])),
      byKey: new Map(list.map((environment) => [environment.key, environment._id])),
    }
  }

  /** Keys to ids; an unknown key is a 422 on its own entry, as the keys route does. */
  private resolveEnvs(
    envs: Environments,
    keys: string[] | null | undefined,
  ): Types.ObjectId[] | null {
    if (keys === undefined || keys === null) return null
    const fields: Record<string, string> = {}
    const ids: Types.ObjectId[] = []
    keys.forEach((key, index) => {
      const id = envs.byKey.get(key)
      if (id) ids.push(id)
      else fields[`envs.${index}`] = NO_SUCH_ENVIRONMENT
    })
    if (Object.keys(fields).length > 0) {
      throw new FieldValidationException(fields, COULD_NOT_SAVE_WEBHOOK)
    }
    return ids
  }

  /** §7.2 at the form: the parser, then the same guarded lookup the socket uses, once. */
  private async checkUrl(raw: string): Promise<string> {
    const { allowHttp, allowPrivateNetworks } = this.config.get().webhooks
    const check = checkWebhookUrl(raw, { allowHttp, allowPrivateNetworks })
    if (!check.ok)
      throw new FieldValidationException({ url: check.sentence }, COULD_NOT_SAVE_WEBHOOK)
    const sentence = await this.http.resolveForSave(check.host)
    if (sentence) throw new FieldValidationException({ url: sentence }, COULD_NOT_SAVE_WEBHOOK)
    return raw.trim()
  }

  private async cancelWaiting(subscriptionId: Types.ObjectId, sentence: string): Promise<void> {
    const now = this.clock.now()
    await this.deliveryRows
      .updateMany(
        { subscriptionId, status: { $in: ['pending', 'delivering'] } },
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
  }
}

/** `whsec_` + 32 random bytes, base64url, as `qs_` is minted. Shown once. */
function newSecret(): string {
  return 'whsec_' + randomBytes(SECRET_BYTES).toString('base64url')
}
