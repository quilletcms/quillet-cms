import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import type { ZodType } from 'zod'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { projectOf, ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { COULD_NOT_STAGE, stageImportSchema } from './inputs'
import {
  ImportsService,
  type ImportContext,
  type ImportStagedView,
  type ImportStateView,
} from './imports.service'

function contextOf(req: Request): ImportContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

/**
 * The server half of backup and restore.
 *
 * Project-level rather than under `/envs/:env`, because one archive carries
 * every environment and the commit writes them in one call — an environment in
 * the path would make a two-environment restore two requests that could not
 * share the asset bytes they both point at. A key bound to one environment is
 * still held to it: `stage` refuses any target that is not the one it was
 * minted for.
 *
 * `editor` and `content:write` **and** `content:publish`, because the commit
 * restores publish pointers: an import is a push and a publish in one
 * transaction, so it needs what both of them need.
 */
@Controller('api/v1/projects/:project/import')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('import')
export class ImportController {
  constructor(private readonly imports: ImportsService) {}

  @Post()
  @HttpCode(201)
  @RequireRole('editor')
  @RequireScope('content:write', 'content:publish')
  @ApiRoute({
    id: 'import.stage',
    summary: 'Stage an archive',
    description:
      'The archive of `quillet backup` minus its asset bytes: `manifest.json`, ' +
      '`environments.json`, `folders.json`, `assets/index.json`, and the archived ' +
      'documents of each target environment keyed by that environment’s key. Nothing ' +
      'is written into the project — the answer says which asset bytes to upload ' +
      'next, and the commit is a separate call. ' +
      'Everything is checked here, so that the commit has nothing left to discover: ' +
      'the format must be 1; every named environment must exist and hold no ' +
      'documents at all, deleted ones included (409 `not_empty`); every key must be a ' +
      'legal key and every locale one of the project’s (422 on `locales`, naming the ' +
      'missing ones); every version history must run consecutively upwards with each ' +
      '`contentHash` recomputed and matching; a `published` pointer must name a ' +
      'version the archive carries; every asset id must be an asset id, and an id this ' +
      'project already holds with different bytes — or bytes it already holds under ' +
      'another id — is 409 `asset_conflict`; the bytes still to arrive must fit the ' +
      'project’s quota (409 `quota_exceeded`); and every `{"$asset": …}` and ' +
      '`{"$ref": …}` in every version of every body must resolve, the first against the ' +
      'archive or the project, the second against the same environment’s archive. ' +
      'A staged import lives one hour, and its body limit is `IMPORT_MAX_BYTES` — ' +
      '256MB by default — rather than `JSON_BODY_LIMIT`; `Content-Encoding: gzip` is ' +
      'decoded before it is measured.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    body: stageImportSchema,
    status: 201,
    response: view('ImportStagedView'),
    responseDescription: 'The staged import, and which asset bytes it still needs.',
    errors: ['forbidden', 'notFound', 'importConflict', 'payloadTooLarge', 'validation'],
  })
  async stage(@Req() req: Request, @Body() body: unknown): Promise<ImportStagedView> {
    return this.imports.stage(contextOf(req), parse(stageImportSchema, body, COULD_NOT_STAGE))
  }

  @Get(':importId')
  @RequireRole('editor')
  @RequireScope('content:write', 'content:publish')
  @ApiRoute({
    id: 'import.get',
    summary: 'Read a staged import',
    description:
      'What has arrived and what has not: the asset ids still missing are what a ' +
      'resumed upload sends, and `committed` names the environments already written. ' +
      'A committed or aborted import is deleted with its staged rows, so a 404 here ' +
      'after a successful commit is the ordinary answer rather than a problem.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'importId'],
    status: 200,
    response: view('ImportStateView'),
    responseDescription: 'Where the import has got to.',
    errors: ['forbidden', 'notFound'],
  })
  async get(@Req() req: Request, @Param('importId') id: string): Promise<ImportStateView> {
    return this.imports.state(contextOf(req), id)
  }
}

/** The body as the schema says it is, or a 422 under the route's heading. */
function parse<T>(schema: ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data
}
