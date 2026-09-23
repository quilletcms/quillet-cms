import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { compareSchema, COULD_NOT_COMPARE, parseInput } from './inputs'
import { PromotionRateLimitGuard } from './promotion-rate-limit.guard'
import { PromotionService } from './promotion.service'
import type { CompareResponse } from './views'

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
    responseDescription: 'One page of the report, newest scope first, with a summary.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async compare(@Req() req: Request, @Body() body: unknown): Promise<CompareResponse> {
    return this.promotion.compare(
      contextOf(req),
      parseInput(compareSchema, body, COULD_NOT_COMPARE),
    )
  }
}
