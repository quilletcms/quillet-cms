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
import { SessionGuard } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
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
@UseGuards(SessionGuard, ProjectRoleGuard)
export class MembersController {
  constructor(private readonly memberships: MembershipsService) {}

  /**
   * Editors may see who else works on the project — they collaborate with
   * them — but a viewer has no reason to enumerate the team.
   */
  @Get()
  @RequireRole('editor')
  async list(@Req() req: Request): Promise<MemberView[]> {
    return this.memberships.list(projectOf(req)._id.toString())
  }

  /** Owners only: adding a member hands out access to everything in the project. */
  @Post()
  @RequireRole('owner')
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
  async remove(@Req() req: Request, @Param('userId') userId: string): Promise<void> {
    const removed = await this.memberships.remove(projectOf(req)._id.toString(), userId)
    if (!removed) throw new NotFoundException('That person is not a member of this project.')
  }
}
