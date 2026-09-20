import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { COULD_NOT_OPEN, mintPreviewTokenSchema, NEEDS_A_PERSON } from './inputs'
import { PreviewMintRateLimitGuard } from './preview-rate-limit.guard'
import { PreviewService } from './preview.service'
import type { PreviewTokenView } from './views'

/**
 * The one route that mints a preview token (§5).
 *
 * Under `envs/:env` rather than `environments/:env` because it is a content
 * gesture rather than a setting: the same prefix documents, publishing,
 * schemas and sync are addressed by, and the same `EnvironmentParamGuard` that
 * keys a CLI key to its own environment.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, PreviewMintRateLimitGuard)
@ApiResource('environments')
export class PreviewController {
  constructor(private readonly preview: PreviewService) {}

  @Post('preview-tokens')
  @HttpCode(201)
  @RequireRole('editor')
  @ApiRoute({
    id: 'environments.previewToken',
    summary: 'Mint a website preview token',
    description:
      'A pass to one document, in one locale, of this environment, valid for fifteen ' +
      'minutes, and the address on the customer’s own site to open it at — the ' +
      'environment’s `previewUrl` with `token`, `key` and `locale` appended, keeping any ' +
      'query it already carried. **Editors and owners only, and people only:** an API ' +
      'key is refused however it is scoped, because a token that opens unpublished work ' +
      'belongs to somebody accountable for it; a personal access token is that person ' +
      'and is accepted. Thirty a minute per credential. The token is not a credential ' +
      'for this API — the delivery read it opens still needs the site’s delivery key — ' +
      'and it is not stored, so it cannot be revoked one at a time. Set the ' +
      'environment’s preview URL first, or this answers 422 on `_form`.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    body: mintPreviewTokenSchema,
    status: 201,
    response: view('PreviewTokenView'),
    responseDescription: 'The token, when it expires, and the address to open.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async mint(@Req() req: Request, @Body() body: unknown): Promise<PreviewTokenView> {
    // People only, in the handler rather than in a guard: `ProjectRoleGuard`
    // answers "may this caller work on this project", and a CLI key holding
    // `content:write` genuinely may. What is refused here is narrower and is
    // this route's own rule — the same shape `projects.controller.ts`'s
    // `userIdOf` uses, narrowing the actor rather than trusting a guard to
    // have done it.
    if (req.actor?.kind !== 'user') throw new ForbiddenException(NEEDS_A_PERSON)

    const parsed = mintPreviewTokenSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_OPEN)
    }
    // The locale is resolved inside the service rather than here: the three
    // refusals are ordered preview URL, locale, key, and an argument resolved
    // in this call would answer before the environment's own refusal.
    return this.preview.mint(
      projectOf(req),
      environmentOf(req),
      parsed.data.key,
      parsed.data.locale,
    )
  }
}
