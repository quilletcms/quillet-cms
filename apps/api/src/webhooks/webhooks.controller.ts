import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import {
  COULD_NOT_LIST_DELIVERIES,
  COULD_NOT_SAVE_WEBHOOK,
  createWebhookSchema,
  deliveriesQuerySchema,
  patchWebhookSchema,
} from './inputs'
import { WebhookTestRateLimitGuard } from './test-rate-limit.guard'
import type {
  CreatedWebhookView,
  DeliveryDetailView,
  DeliveryPage,
  DeliveryView,
  WebhookView,
} from './views'
import { WebhooksService, type WebhookContext } from './webhooks.service'

function contextOf(req: Request): WebhookContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

const OWNERS_ONLY =
  'Owners only, and never an API key: a subscription hands the shape of the project’s ' +
  'activity to an outside URL, and the list of where a project’s events go is a map of its integrations.'

/**
 * Subscriptions, and what happened to their deliveries (§9).
 *
 * Owner-only, all of it, on the same reasoning as keys: `@RequireRole('owner')`
 * is one no scope satisfies, so an API key is refused as on the keys routes.
 */
@Controller('api/v1/projects/:project/webhooks')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.list',
    summary: 'List a project’s webhooks',
    description: `${OWNERS_ONLY} Every subscription of the project, oldest first — at most 20, so no paging.`,
    auth: [SESSION_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('WebhookView'),
    responseDescription: 'Every webhook of the project, without secrets.',
    errors: ['forbidden', 'notFound'],
  })
  list(@Req() req: Request): Promise<WebhookView[]> {
    return this.webhooks.list(contextOf(req))
  }

  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.create',
    summary: 'Create a webhook',
    description:
      `${OWNERS_ONLY} The only response, with rotate-secret, that carries the secret. The URL must be ` +
      'https:// (http:// only where the deployment allows it), carry no username or password, and ' +
      'resolve to a public address — a private one is refused here and again at delivery. ' +
      '`envs` names environments by key; leave it out, or send null, for all of them. At most 20 per project.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createWebhookSchema,
    status: 201,
    response: view('CreatedWebhookView'),
    responseDescription:
      'The new webhook, with its secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<CreatedWebhookView> {
    const parsed = createWebhookSchema.safeParse(body)
    if (!parsed.success)
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_WEBHOOK)
    return this.webhooks.create(contextOf(req), parsed.data)
  }

  @Get(':id')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.get',
    summary: 'Read a webhook',
    description: `${OWNERS_ONLY} One subscription as the list shows it — its URL, its events, its environments, when it last delivered and why it is paused — and never its secret, which is shown only when it is created or rotated.`,
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('WebhookView'),
    responseDescription: 'The webhook, without its secret.',
    errors: ['forbidden', 'notFound'],
  })
  get(@Req() req: Request, @Param('id') id: string): Promise<WebhookView> {
    return this.webhooks.get(contextOf(req), id)
  }

  @Patch(':id')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.update',
    summary: 'Edit a webhook',
    description:
      'Every field optional; an unknown field is a 422 on that field. A new `url` is checked as on ' +
      'creation and the secret stays. `active: false` cancels the deliveries still waiting; ' +
      '`active: true` on a paused webhook clears the pause and the failure count — redeliver what ' +
      'it missed from its deliveries.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    body: patchWebhookSchema,
    status: 200,
    response: view('WebhookView'),
    responseDescription: 'The webhook as it is now.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WebhookView> {
    const parsed = patchWebhookSchema.safeParse(body)
    if (!parsed.success)
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_WEBHOOK)
    return this.webhooks.patch(contextOf(req), id, parsed.data)
  }

  @Delete(':id')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'webhooks.delete',
    summary: 'Delete a webhook',
    description:
      'Hard, and cascading: its deliveries go with it. A second delete is 404 — unlike a key’s revoke, a webhook is gone.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 204,
    responseDescription: 'The webhook and its log are gone.',
    errors: ['forbidden', 'notFound'],
  })
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    await this.webhooks.remove(contextOf(req), id)
  }

  @Post(':id/rotate-secret')
  @RequireRole('owner')
  @HttpCode(200)
  @ApiRoute({
    id: 'webhooks.rotateSecret',
    summary: 'Rotate a webhook’s secret',
    description:
      'A new secret, shown once. The old one signs alongside it for 24 hours as a second `v1` in ' +
      '`Quillet-Signature`, then is dropped; rotating again within that time replaces the old one at once.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('CreatedWebhookView'),
    responseDescription: 'The webhook with its new secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'notFound'],
  })
  rotate(@Req() req: Request, @Param('id') id: string): Promise<CreatedWebhookView> {
    return this.webhooks.rotate(contextOf(req), id)
  }

  @Post(':id/test')
  @RequireRole('owner')
  @HttpCode(200)
  @UseGuards(WebhookTestRateLimitGuard)
  @ApiRoute({
    id: 'webhooks.test',
    summary: 'Send a test event',
    description:
      'Writes a `ping` delivery and sends it now, through the same code every delivery uses, ' +
      'answering the finished row — `delivered` with the code, or `failed` with the sentence. Takes ' +
      'as long as the attempt, up to the timeout. Refused while the webhook is off, and past ten a ' +
      'minute per webhook. A ping updates the last delivery and never the failure count.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('DeliveryView'),
    responseDescription: 'The ping, as it finished.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  test(@Req() req: Request, @Param('id') id: string): Promise<DeliveryView> {
    return this.webhooks.test(contextOf(req), id)
  }

  @Get(':id/deliveries')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.listDeliveries',
    summary: 'List a webhook’s deliveries',
    description:
      'The last 30 days, newest first, keyset on the delivery id. One `status` at a time, or ' +
      'none. The id carries the millisecond a delivery was written rather than a sequence, so ' +
      'two written in the same instant have no order between them.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    query: deliveriesQuerySchema,
    status: 200,
    response: view('DeliveryPage'),
    responseDescription: 'A page of deliveries and where to resume.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  listDeliveries(
    @Req() req: Request,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<DeliveryPage> {
    const parsed = deliveriesQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST_DELIVERIES)
    }
    return this.webhooks.deliveries(contextOf(req), id, parsed.data)
  }

  @Get(':id/deliveries/:deliveryId')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.getDelivery',
    summary: 'Read a delivery',
    description:
      'With its stored payload, every attempt, and the first 4 KB of the last response — text, never rendered.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook', 'deliveryId'],
    status: 200,
    response: view('DeliveryDetailView'),
    responseDescription: 'The delivery in full.',
    errors: ['forbidden', 'notFound'],
  })
  getDelivery(
    @Req() req: Request,
    @Param('id') id: string,
    @Param('deliveryId') deliveryId: string,
  ): Promise<DeliveryDetailView> {
    return this.webhooks.delivery(contextOf(req), id, deliveryId)
  }

  @Post(':id/deliveries/:deliveryId/redeliver')
  @RequireRole('owner')
  @HttpCode(201)
  @ApiRoute({
    id: 'webhooks.redeliver',
    summary: 'Send a delivery again',
    description:
      'A new delivery with a new id and the original’s payload, `redeliveredFrom` naming it — any ' +
      'status may be redelivered. Refused while the webhook is off; 404 for a delivery the 30-day retention has removed.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook', 'deliveryId'],
    status: 201,
    response: view('DeliveryView'),
    responseDescription: 'The new delivery, queued.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  redeliver(
    @Req() req: Request,
    @Param('id') id: string,
    @Param('deliveryId') deliveryId: string,
  ): Promise<DeliveryView> {
    return this.webhooks.redeliver(contextOf(req), id, deliveryId)
  }
}
