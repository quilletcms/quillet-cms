import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { SessionGuard } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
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
@UseGuards(SessionGuard, ProjectRoleGuard)
export class EnvironmentsController {
  constructor(private readonly environments: EnvironmentsService) {}

  @Get()
  @RequireRole('viewer')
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
