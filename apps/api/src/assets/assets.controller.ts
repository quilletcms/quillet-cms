import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { SchemaObject } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { formatBytes } from '../common/bytes'
import { FieldValidationException, FORM_FIELD, zodToFields } from '../common/errors/field-error'
import { ConfigService } from '../config/config.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { projectOf, ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { AssetsService, type AssetContext } from './assets.service'
import {
  COULD_NOT_SAVE,
  COULD_NOT_UPLOAD,
  listAssetsQuerySchema,
  parseListAssetsQuery,
  patchAssetSchema,
} from './inputs'
import { readUpload } from './upload-reader'
import { AssetUploadRateLimitGuard } from './upload-rate-limit.guard'
import type { AssetPage, AssetReferencesView, AssetView } from './views'

/** Documented as multipart rather than JSON: the one route that takes bytes. */
const UPLOAD_BODY: SchemaObject = {
  type: 'object',
  required: ['file'],
  properties: {
    file: {
      type: 'string',
      format: 'binary',
      description: 'Exactly one file part. Its type is sniffed; the declared one is ignored.',
    },
    alt: {
      type: 'string',
      maxLength: 500,
      description: 'Alternative text for an image. Optional.',
    },
    visibility: {
      type: 'string',
      enum: ['public', 'private'],
      default: 'public',
      description:
        'Who may read the bytes. A private file is served only against a signed, expiring URL. Optional.',
    },
    folder: {
      type: 'string',
      description: 'The id of the folder to upload into. Absent uploads to the project root.',
    },
  },
}

function contextOf(req: Request): AssetContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

/**
 * Project-level, not environment-addressed (§5): an asset is inert until a
 * document names it, and writing that document is already guarded — so an
 * environment-bound CLI key reaches every route here.
 */
@Controller('api/v1/projects/:project/assets')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('assets')
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @HttpCode(201)
  @UseGuards(AssetUploadRateLimitGuard)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'assets.upload',
    summary: 'Upload a file',
    description:
      'One multipart file part named `file`, an optional text part `alt`, an optional text part ' +
      '`visibility` (`public` by default), and an optional text part `folder` naming the folder to ' +
      'upload into (absent uploads to the project root). The type is sniffed from the ' +
      'bytes and must be on the allow-list; a raster image is stored after one pass that applies EXIF ' +
      'orientation and strips every metadata block. The same bytes already in the project answer 200 with ' +
      'the existing asset — nothing about it changes, including its folder — unless the upload named the ' +
      'other `visibility`, which is a 409 `visibility_mismatch` carrying that asset. Over the cap is 413; ' +
      'over the project’s quota is 409 `quota_exceeded`; too many uploads is 429 with `Retry-After`.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    consumes: 'multipart/form-data',
    multipart: UPLOAD_BODY,
    status: 201,
    response: view('AssetView'),
    responseDescription:
      'The asset that was created — or, on 200, the one that already held these bytes.',
    extraResponses: [
      {
        status: 200,
        description: 'These bytes were already in the project; this is that asset.',
        response: view('AssetView'),
      },
    ],
    errors: [
      'forbidden',
      'notFound',
      'uploadConflict',
      'payloadTooLarge',
      'validation',
      'rateLimited',
      'storageUnavailable',
    ],
  })
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AssetView> {
    const max = this.config.get().assets.maxBytes
    const read = await readUpload(req, max)
    if (read.kind === 'too-large') {
      throw new PayloadTooLargeException({
        error: 'payload_too_large',
        message: `Files may be at most ${formatBytes(max)}.`,
      })
    }
    if (read.kind === 'malformed') {
      throw new FieldValidationException(
        { [FORM_FIELD]: 'This upload could not be read; send it again.' },
        COULD_NOT_UPLOAD,
      )
    }
    if (read.kind === 'extra-file') {
      throw new FieldValidationException(
        { [FORM_FIELD]: 'Upload one file per request.' },
        COULD_NOT_UPLOAD,
      )
    }
    if (read.kind === 'no-file') {
      throw new FieldValidationException({ file: 'Choose a file.' }, COULD_NOT_UPLOAD)
    }
    const { view: created, created: isNew } = await this.assets.upload(
      contextOf(req),
      read.file,
      read.alt,
      read.visibility,
      read.folder,
    )
    res.status(isNew ? 201 : 200)
    return created
  }

  @Get()
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'assets.list',
    connectedApp: true,
    summary: 'List a project’s files',
    description:
      'Newest first, paged with an opaque `cursor`; `q` searches names, `mime` filters by type or ' +
      'family and may repeat, and `folder` narrows to one folder’s id or `root`. Absent, `folder` ' +
      'returns files at every level. Every page carries the project’s usage against its quota.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    query: listAssetsQuerySchema,
    status: 200,
    response: view('AssetPage'),
    responseDescription: 'One page of assets, and the project’s usage.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<AssetPage> {
    return this.assets.list(contextOf(req), parseListAssetsQuery(query))
  }

  @Get(':id')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'assets.get',
    connectedApp: true,
    summary: 'Read one file’s metadata',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'id'],
    status: 200,
    response: view('AssetView'),
    responseDescription: 'The asset.',
    errors: ['forbidden', 'notFound'],
  })
  async get(@Req() req: Request, @Param('id') id: string): Promise<AssetView> {
    return this.assets.byId(contextOf(req), id)
  }

  @Patch(':id')
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'assets.patch',
    summary: 'Rename a file, change its alt text, its visibility, or its folder',
    description:
      'The four mutable fields; none is versioned, and a change reaches every page that ' +
      'embeds the asset on its next read without a publish. `alt: null` clears it; ' +
      '`folderId: null` moves the file back to the project root.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'id'],
    body: patchAssetSchema,
    status: 200,
    response: view('AssetView'),
    responseDescription: 'The asset as it now stands.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async patch(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AssetView> {
    const parsed = patchAssetSchema.safeParse(body)
    if (!parsed.success)
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE)
    return this.assets.patch(contextOf(req), id, parsed.data)
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'assets.delete',
    summary: 'Delete a file',
    description:
      'Hard: the bytes and the row. Refused with 409 `in_use` while any live document in any ' +
      'environment names the asset — the referrers, with their environment, are in the body, and ' +
      'the references route lists them in full.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'id'],
    status: 204,
    responseDescription: 'The asset and its bytes are gone.',
    errors: ['forbidden', 'notFound', 'assetInUse', 'storageUnavailable'],
  })
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    await this.assets.remove(contextOf(req), id)
  }

  @Get(':id/references')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'assets.references',
    connectedApp: true,
    summary: 'List the documents that use a file',
    description:
      'Every live document in every environment whose current version points at the asset, once ' +
      'per place, capped at 200 and sorted by environment, key, locale and path.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'id'],
    status: 200,
    response: view('AssetReferencesView'),
    responseDescription: 'Where the file is used.',
    errors: ['forbidden', 'notFound'],
  })
  async references(@Req() req: Request, @Param('id') id: string): Promise<AssetReferencesView> {
    return this.assets.references(contextOf(req), id)
  }
}
