import {
  Controller,
  ForbiddenException,
  Get,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { ConfigService } from '../config/config.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { apiVersion } from '../openapi/workspace'
import { DELIVERY_KEY_ON_MANAGEMENT_API } from '../projects/guards/project-role.guard'
import type { AboutView } from './views.schema'

/**
 * Which build of Quillet is answering.
 *
 * For whoever is looking at a deployment and wondering what is running on it:
 * the dashboard draws it at the bottom of the account menu, and a CLI key may
 * ask the same question. Behind `ActorGuard` rather than public, as every
 * other management route is — a version string is not a secret, but which
 * version an installation runs is nobody's business until they have signed in.
 *
 * The version is read once, here, rather than per request: it is the package's
 * own and cannot change while the process runs.
 */
@Controller('api/v1/about')
@ApiResource('about')
export class AboutController {
  private readonly version = apiVersion()

  constructor(private readonly config: ConfigService) {}

  @Get()
  @UseGuards(ActorGuard)
  @ApiRoute({
    id: 'about.get',
    summary: 'Which build this is',
    description:
      'The package version this installation runs — the one a release tags the image ' +
      'with — and the commit it was built from, when the build recorded one in ' +
      '`BUILD_REVISION`. `revision` is `null` for a checkout running from source.',
    auth: [SESSION_AUTH, KEY_AUTH],
    status: 200,
    response: view('AboutView'),
    responseDescription: 'The version and, when known, the revision.',
    errors: ['forbidden'],
  })
  about(@Req() req: Request): AboutView {
    const actor = req.actor
    // The guard always leaves an actor behind; this turns a route accidentally
    // mounted without one into a 401 rather than a crash.
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    // A delivery key is public by design and confined to `/d/v1`: the same
    // sentence `ProjectRoleGuard` and `auth/me` answer it with.
    if (actor.kind === 'key' && actor.keyKind !== 'cli') {
      throw new ForbiddenException(DELIVERY_KEY_ON_MANAGEMENT_API)
    }
    return { version: this.version, revision: this.config.get().revision }
  }
}
