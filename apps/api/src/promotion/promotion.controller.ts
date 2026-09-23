import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { assertScope, RequireScope } from '../projects/guards/require-scope.decorator'
import {
  compareSchema,
  COULD_NOT_COMPARE,
  COULD_NOT_LIST_PROMOTIONS,
  COULD_NOT_PROMOTE,
  parseInput,
  promoteSchema,
  promotionsQuerySchema,
} from './inputs'
import { PromotionRateLimitGuard } from './promotion-rate-limit.guard'
import { PromotionService } from './promotion.service'
import type { CompareResponse, PromoteResponse, PromotionPage, PromotionView } from './views'

/**
 * Compare, promote and the record — all addressed at the **target**.
 *
 * `{env}` is the environment the report is *about* and the one a promotion
 * writes into; the source is a body field. Addressed this way round so the
 * route sits where the promotion's does and so the existing guards apply
 * unchanged: `EnvironmentParamGuard` resolves the target, and a key bound to
 * another environment is already refused on it.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, PromotionRateLimitGuard)
@ApiResource('promotion')
export class PromotionController {
  constructor(private readonly promotion: PromotionService) {}

  @Post('compare')
  // 200 rather than Nest's default 201: nothing was created, and nothing could
  // have been — this route only reads.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.compare',
    summary: 'Compare two environments',
    description:
      'A read-only report of how this environment stands against another, folder by ' +
      'folder and locale by locale. The environment in the path is the **target** — ' +
      'the one a later promotion would write into — and `from` names the source. ' +
      'Needs only `content:read`: running it twice answers the same report.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: compareSchema,
    status: 200,
    response: view('CompareResponse'),
    responseDescription: 'One page of the report, in (key, locale) order, with a summary.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async compare(@Req() req: Request, @Body() body: unknown): Promise<CompareResponse> {
    return this.promotion.compare(
      contextOf(req),
      parseInput(compareSchema, body, COULD_NOT_COMPARE),
    )
  }

  @Post('promote')
  // 200, not 201: some of the batch was created and some updated, and the body
  // says which — a single status code cannot.
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'promotion.promote',
    summary: 'Promote documents from another environment',
    description:
      'Copies the named documents from `from` into this environment in one ' +
      'transaction: the source’s current head becomes a new draft here, a key the ' +
      'source no longer has is deleted here, and `publish: true` makes them live in ' +
      'the same transaction — which needs `content:publish` as well, and measures ' +
      'every body against this environment’s **published** schemas. Every entry is ' +
      'guarded by the target head the caller last saw. Nothing is applied on any ' +
      'refusal.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: promoteSchema,
    status: 200,
    response: view('PromoteResponse'),
    responseDescription: 'What each entry did, in the order it was asked for.',
    // `baseMismatch` rather than `conflict` or `inUse`: one key per status, and
    // this route's 409 is any of the three envelopes — the key documents all.
    errors: [
      'forbiddenBatch',
      'notFound',
      'baseMismatch',
      'payloadTooLarge',
      'rateLimited',
      'validation',
    ],
  })
  async promote(@Req() req: Request, @Body() body: unknown): Promise<PromoteResponse> {
    const input = parseInput(promoteSchema, body, COULD_NOT_PROMOTE)
    // Before the service is called and before a row of either environment is
    // read: a key holding `content:write` alone may promote drafts and may not
    // publish them (§5.5). `RequireScope` takes the scopes a route always
    // needs, and this one is needed only when the body asks for it.
    if (input.publish) assertScope(req, 'content:publish')
    return this.promotion.promote(contextOf(req), input)
  }

  @Get('promotions')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.list',
    summary: 'List the promotions into an environment',
    description:
      'Every promotion and clone that committed **into** this environment, newest ' +
      'first. Summaries only: the entries are on the one-record route, so ten ' +
      'records cost ten small rows.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: promotionsQuerySchema,
    status: 200,
    response: view('PromotionPage'),
    responseDescription: 'A page of the trail, newest first.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<PromotionPage> {
    return this.promotion.list(
      contextOf(req),
      parseInput(promotionsQuerySchema, query, COULD_NOT_LIST_PROMOTIONS),
    )
  }

  @Get('promotions/:id')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.get',
    summary: 'Read one promotion',
    description: 'One record with what each of its entries did, in the order it was asked for.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'promotion'],
    status: 200,
    response: view('PromotionView'),
    responseDescription: 'The record, with its entries.',
    errors: ['forbidden', 'notFound', 'rateLimited'],
  })
  async one(@Req() req: Request, @Param('id') id: string): Promise<PromotionView> {
    return this.promotion.one(contextOf(req), id)
  }
}
