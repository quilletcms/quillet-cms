import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../../common/errors/field-error'
import { ApiResource, ApiRoute } from '../../openapi/api-route.decorator'
import { view } from '../../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../../openapi/security'
import { projectOf, ProjectRoleGuard } from '../../projects/guards/project-role.guard'
import { RequireRole } from '../../projects/guards/require-role.decorator'
import { RequireScope } from '../../projects/guards/require-scope.decorator'
import type { AssetContext } from '../assets.service'
import { AssetFoldersService } from './asset-folders.service'
import {
  COULD_NOT_CREATE_FOLDER,
  COULD_NOT_SAVE_FOLDER,
  createFolderSchema,
  patchFolderSchema,
} from './inputs'
import type { FolderList, FolderView } from './views'

function contextOf(req: Request): AssetContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

/**
 * Folders: how a project organises its media library. Behind the same guards
 * as the asset routes they sit beside, at the same roles — reading needs
 * viewer, writing needs editor and `content:write`.
 */
@Controller('api/v1/projects/:project/folders')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('folders')
export class AssetFoldersController {
  constructor(private readonly folders: AssetFoldersService) {}

  @Get()
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'folders.list',
    connectedApp: true,
    summary: 'List a project’s folders',
    description:
      'Every folder, flat, each carrying its `parentId`. Not paged: a project’s ' +
      'folders are made by hand and number in the dozens.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: view('FolderList'),
    responseDescription: 'Every folder of the project.',
    errors: ['forbidden', 'notFound'],
  })
  async list(@Req() req: Request): Promise<FolderList> {
    return this.folders.list(contextOf(req))
  }

  @Post()
  @HttpCode(201)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'folders.create',
    summary: 'Create a folder',
    description:
      'At the root, or nested under `parentId`. Refused past 5 levels deep, and when ' +
      'a sibling already holds the name.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    body: createFolderSchema,
    status: 201,
    response: view('FolderView'),
    responseDescription: 'The folder that was created.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<FolderView> {
    const parsed = createFolderSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_CREATE_FOLDER)
    }
    return this.folders.create(contextOf(req), parsed.data)
  }

  @Patch(':folderId')
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'folders.patch',
    summary: 'Rename a folder, move it, or both',
    description:
      'A rename and a move in one write, checked against the parent it will have ' +
      'once the call completes. Refused if the move would nest a folder inside ' +
      'itself, inside its own descendant, or past 5 levels deep.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'folderId'],
    body: patchFolderSchema,
    status: 200,
    response: view('FolderView'),
    responseDescription: 'The folder as it now stands.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async patch(
    @Req() req: Request,
    @Param('folderId') folderId: string,
    @Body() body: unknown,
  ): Promise<FolderView> {
    const parsed = patchFolderSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_FOLDER)
    }
    return this.folders.patch(contextOf(req), folderId, parsed.data)
  }

  @Delete(':folderId')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'folders.delete',
    summary: 'Delete a folder',
    description:
      'Refused with 409 `in_use` while the folder holds any file or subfolder — ' +
      'nothing recurses, so a folder is only ever deleted once it is empty.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'folderId'],
    status: 204,
    responseDescription: 'The folder is gone.',
    errors: ['forbidden', 'notFound', 'inUse'],
  })
  async remove(@Req() req: Request, @Param('folderId') folderId: string): Promise<void> {
    await this.folders.remove(contextOf(req), folderId)
  }
}
