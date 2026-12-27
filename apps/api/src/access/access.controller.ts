import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { actorRef } from '../auth/actor'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { AccessService } from './access.service'
import {
  COULD_NOT_CREATE_GROUP,
  COULD_NOT_RENAME_GROUP,
  COULD_NOT_SET_LIMIT,
  groupBodySchema,
  setLimitSchema,
} from './inputs'
import type { AccessGroupView, AccessView } from './views'

/**
 * A project's access groups, and the limits that keep a folder or a data lake
 * to some of its delivery keys.
 *
 * Anyone on the project may read them: an editor deciding where to put content
 * has to know who will read it there. Only an owner changes them, because a
 * change decides what a credential outside the project can read. Groups are
 * named in paths and bodies; a group's view also carries its id, which keys
 * and limits hold it by.
 */
@Controller('api/v1/projects/:project/access')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('access')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get()
  @RequireRole('viewer')
  @ApiRoute({
    id: 'access.get',
    summary: 'Read a project’s access groups and limits',
    description:
      'Viewers and above. A `cli` key of the project may read it too, as it may read the ' +
      'project; a delivery key may not. Content no limit names is public: every delivery ' +
      'key of the environment reads it. A limit names the groups whose delivery keys read ' +
      'it, and a limit with no groups is read by none.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: view('AccessView'),
    responseDescription: 'The groups by name, and the limits by kind and path.',
    errors: ['forbidden', 'notFound'],
  })
  get(@Req() req: Request): AccessView {
    return this.access.view(projectOf(req))
  }

  @Post('groups')
  @RequireRole('owner')
  @ApiRoute({
    id: 'access.createGroup',
    summary: 'Create an access group',
    description:
      'Owners only. A name is lowercase letters, digits and dashes, starting with a letter ' +
      'or a digit, at most 64 characters, and unique in the project; a project holds at ' +
      'most 50 groups. A delivery key joins a group when it is minted or moved.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: groupBodySchema,
    status: 201,
    response: view('AccessGroupView'),
    responseDescription: 'The new group.',
    errors: ['forbidden', 'notFound', 'validation', 'conflict'],
  })
  async createGroup(@Req() req: Request, @Body() body: unknown): Promise<AccessGroupView> {
    const parsed = groupBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_CREATE_GROUP)
    }
    return this.access.createGroup(projectOf(req), parsed.data.name)
  }

  @Patch('groups/:group')
  @RequireRole('owner')
  @ApiRoute({
    id: 'access.renameGroup',
    summary: 'Rename an access group',
    description:
      'Owners only. Keys and limits follow the group to its new name: they hold it by id. ' +
      'The new name follows the same rules as a new group’s.',
    auth: [SESSION_AUTH],
    params: ['project', 'group'],
    body: groupBodySchema,
    status: 200,
    response: view('AccessGroupView'),
    responseDescription: 'The group, under its new name.',
    errors: ['forbidden', 'notFound', 'validation', 'conflict'],
  })
  async renameGroup(
    @Req() req: Request,
    @Param('group') group: string,
    @Body() body: unknown,
  ): Promise<AccessGroupView> {
    const parsed = groupBodySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_RENAME_GROUP)
    }
    return this.access.renameGroup(projectOf(req), group, parsed.data.name)
  }

  @Delete('groups/:group')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'access.deleteGroup',
    summary: 'Delete an access group',
    description:
      'Owners only. Refused with `group_in_use` while a key that is not revoked belongs to ' +
      'the group or a limit names it: move those keys and limits first. A revoked key may ' +
      'keep naming a group that is gone; it authenticates nothing.',
    auth: [SESSION_AUTH],
    params: ['project', 'group'],
    status: 204,
    responseDescription: 'The group is gone.',
    errors: ['forbidden', 'notFound', 'groupInUse'],
  })
  async deleteGroup(@Req() req: Request, @Param('group') group: string): Promise<void> {
    await this.access.deleteGroup(projectOf(req), group)
  }

  @Put('limits')
  @RequireRole('owner')
  @ApiRoute({
    id: 'access.setLimit',
    summary: 'Make a folder or a data lake public, or limit it to groups',
    description:
      'Owners only. A folder `path` ends in a slash, is not the root, and is not under ' +
      '`_schemas/` or `_lakes/`; a lake `path` is the lake’s name. Neither has to exist yet. ' +
      '`public` removes the limit and takes no `groups`. `limited` takes 0 to 20 of the ' +
      'project’s groups, each once; with none, no delivery key reads it — a limit never ' +
      'becomes public by losing its groups. A folder inside or above a limited folder cannot ' +
      'be limited. A project holds at most 200 limits. The delivery API serves a lake whole ' +
      'to a key that may read it.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: setLimitSchema,
    status: 200,
    response: view('AccessView'),
    responseDescription: 'The project’s access after the change.',
    errors: ['forbidden', 'notFound', 'validation', 'conflict'],
  })
  async setLimit(@Req() req: Request, @Body() body: unknown): Promise<AccessView> {
    const parsed = setLimitSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SET_LIMIT)
    }
    if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    return this.access.setLimit(projectOf(req), parsed.data, actorRef(req.actor))
  }
}
