import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { EnvironmentsService } from './environments.service'
import { toEnvironmentView, type EnvironmentView } from './views'

// The same shape as a project slug: an environment key is a path segment in
// every delivery URL, so it has to survive being one unescaped.
const KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/

const createEnvironmentSchema = z.object({
  key: z
    .string('Enter a key.')
    .trim()
    .toLowerCase()
    .min(2, 'Use at least 2 characters.')
    .max(64, 'Use at most 64 characters.')
    .regex(
      KEY_PATTERN,
      'Use lowercase letters, numbers and hyphens, starting with a letter or number.',
    ),
  name: z
    .string('Enter a name.')
    .trim()
    .min(1, 'Enter a name.')
    .max(200, 'Use at most 200 characters.'),
})

@Controller('api/v1/projects/:project/environments')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('environments')
export class EnvironmentsController {
  constructor(private readonly environments: EnvironmentsService) {}

  @Get()
  @RequireRole('viewer')
  @ApiRoute({
    id: 'environments.list',
    summary: 'List a project’s environments',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('EnvironmentView'),
    responseDescription: 'Every environment in the project, the default included.',
    errors: ['forbidden', 'notFound'],
  })
  async list(@Req() req: Request): Promise<EnvironmentView[]> {
    const found = await this.environments.list(projectOf(req)._id.toString())
    return found.map(toEnvironmentView)
  }

  /**
   * Owners only. An environment is part of the project's shape rather than its
   * content, and every one of them is another copy for editors to keep in step.
   */
  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.create',
    summary: 'Create an environment',
    description:
      'Owners only. An environment is part of the project’s shape rather than its ' +
      'content, and every one of them is another copy for editors to keep in step. ' +
      'Never the default — that is decided when the project is created.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createEnvironmentSchema,
    status: 201,
    response: view('EnvironmentView'),
    responseDescription: 'The environment that was created.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = createEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        'Could not create the environment.',
      )
    }
    const created = await this.environments.create(
      projectOf(req)._id.toString(),
      parsed.data.key,
      parsed.data.name,
    )
    return toEnvironmentView(created)
  }
}
