import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from './guards/project-role.guard'
import { RequireRole } from './guards/require-role.decorator'
import { MembershipsService } from './memberships.service'
import { ROLES } from './roles'
import type { MemberView } from './views'

const addMemberSchema = z.object({
  // `z.email()` is the zod 4 spelling.
  email: z.email('Enter a valid email address.'),
  role: z.enum(ROLES, `Choose one of: ${ROLES.join(', ')}.`),
})

@Controller('api/v1/projects/:project/members')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('members')
export class MembersController {
  constructor(private readonly memberships: MembershipsService) {}

  /**
   * Editors may see who else works on the project — they collaborate with
   * them — but a viewer has no reason to enumerate the team.
   */
  @Get()
  @RequireRole('editor')
  @ApiRoute({
    id: 'members.list',
    summary: 'List a project’s members',
    description:
      'Editors and above. They collaborate with the team, so they may see it; a ' +
      'viewer has no reason to enumerate it.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('MemberView'),
    responseDescription: 'Everyone who works on the project.',
    errors: ['forbidden', 'notFound'],
  })
  async list(@Req() req: Request): Promise<MemberView[]> {
    return this.memberships.list(projectOf(req)._id.toString())
  }

  /** Owners only: adding a member hands out access to everything in the project. */
  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'members.add',
    summary: 'Add a member',
    description:
      'Owners only: adding somebody hands out access to everything in the project. ' +
      'The person must already have an account.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: addMemberSchema,
    status: 201,
    response: view('MemberView'),
    responseDescription: 'The member that was added.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async add(@Req() req: Request, @Body() body: unknown): Promise<MemberView> {
    const parsed = addMemberSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not add the member.')
    }
    return this.memberships.add(projectOf(req)._id.toString(), parsed.data.email, parsed.data.role)
  }

  @Delete(':userId')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'members.remove',
    summary: 'Remove a member',
    description: 'Owners only. A project always keeps at least one owner.',
    auth: [SESSION_AUTH],
    params: ['project', 'userId'],
    status: 204,
    responseDescription: 'The person is no longer a member.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async remove(@Req() req: Request, @Param('userId') userId: string): Promise<void> {
    const removed = await this.memberships.remove(projectOf(req)._id.toString(), userId)
    if (!removed) throw new NotFoundException('That person is not a member of this project.')
  }
}
