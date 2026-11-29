import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  PayloadTooLargeException,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { rm } from 'node:fs/promises'
import type { ZodType } from 'zod'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { ActorGuard } from '../auth/guards/actor.guard'
import { formatBytes } from '../common/bytes'
import { FieldValidationException, FORM_FIELD, zodToFields } from '../common/errors/field-error'
import { ConfigService } from '../config/config.module'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { projectOf, ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { ImportCommitService, type ImportCommitView } from './import-commit.service'
import {
  commitImportSchema,
  COULD_NOT_COMMIT,
  COULD_NOT_RECEIVE,
  COULD_NOT_STAGE,
  stageImportSchema,
} from './inputs'
import { readRawBody } from './raw-body'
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
  constructor(
    private readonly imports: ImportsService,
    private readonly commits: ImportCommitService,
    private readonly config: ConfigService,
  ) {}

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
      '`contentHash` recomputed and matching, and each version must fit in one 16MB ' +
      'database row, which every version a CMS wrote does — a history of any length ' +
      'is staged; a `published` pointer must name a ' +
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

  @Put(':importId/assets/:id')
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write', 'content:publish')
  @ApiRoute({
    id: 'import.bytes',
    summary: 'Upload one archived file’s bytes',
    description:
      'The raw bytes of `assets/<id>`, with a `Content-Length` — no multipart envelope, ' +
      'because the archive’s index already says what this file is. The bytes are hashed ' +
      'as they stream and refused unless they match the archive’s `sha256`; their length ' +
      'must be the archive’s `size`; the type is ' +
      'sniffed and must be on the allow-list and be the type the archive recorded. ' +
      'Over `ASSET_MAX_BYTES` is 413, and no `Content-Length` is 422 — a chunked body is ' +
      'the one shape this route cannot bound before reading it. ' +
      'Idempotent: re-sending a file that has already arrived, or one this project was ' +
      'already holding, is a 200 that stores nothing. Image dimensions are not ' +
      're-probed and EXIF is not stripped a second time — the archived `width`, ' +
      '`height` and `animated` are restored as they were, and a second strip pass would ' +
      'change the very bytes the `sha256` is checked against.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'importId', 'id'],
    consumes: 'application/octet-stream',
    multipart: {
      type: 'string',
      format: 'binary',
      description: 'The file, exactly as `assets/<id>` holds it.',
    },
    status: 200,
    response: view('ImportStateView'),
    responseDescription: 'The import, with this asset marked received.',
    errors: ['forbidden', 'notFound', 'payloadTooLarge', 'validation', 'storageUnavailable'],
  })
  async bytes(
    @Req() req: Request,
    @Param('importId') id: string,
    @Param('id') assetId: string,
  ): Promise<ImportStateView> {
    const max = this.config.get().assets.maxBytes
    const read = await readRawBody(req, max)
    if (read.kind === 'too-large') {
      throw new PayloadTooLargeException({
        error: 'payload_too_large',
        message: `Files may be at most ${formatBytes(max)}.`,
      })
    }
    if (read.kind === 'no-length') {
      throw new FieldValidationException(
        { [FORM_FIELD]: 'Send these bytes with a Content-Length.' },
        COULD_NOT_RECEIVE,
      )
    }
    try {
      return await this.imports.receive(contextOf(req), id, assetId, read.body)
    } finally {
      await rm(read.body.path, { force: true })
    }
  }

  @Post(':importId/commit')
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write', 'content:publish')
  @ApiRoute({
    id: 'import.commit',
    summary: 'Write a staged archive into the project',
    description:
      'One transaction per environment, in the `sync/bulk` shape: the asset rows (with ' +
      'the ids, the folders and the timestamps the archive gave them), then the ' +
      '`_schemas/` documents, then every other document with every version, every ' +
      'message, every author and every timestamp the archive carried — and the publish ' +
      'pointer at whichever version was live, which is the whole reason this route ' +
      'exists. `environments` narrows it; absent, every staged environment not yet ' +
      'written is committed. ' +
      'Bodies are **not** re-validated against the schemas: a restore puts back what ' +
      'was valid when it was written. What the schemas now in force refuse is reported ' +
      'under `warnings`, worded exactly as the validate action words it. ' +
      'Refused with 409 `assets_missing` while any needed byte has not arrived. If one ' +
      'environment’s transaction fails the others still commit: the answer is 207, ' +
      '`failed` names it, and the import stays staged so that environment alone can be ' +
      'retried. A commit that leaves nothing staged deletes the import. ' +
      'An id a row now holds with different bytes is 409 `asset_conflict`, as staging ' +
      'would have said had the row existed then: the archive’s pointers would resolve to ' +
      'a file that is not the one they meant.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'importId'],
    body: commitImportSchema,
    status: 200,
    response: view('ImportCommitView'),
    responseDescription: 'What was written, and what the schemas now in force make of it.',
    extraResponses: [
      {
        status: 207,
        description:
          'Some environments committed and at least one did not; `failed` names each ' +
          'with its reason, and the import is still there to retry with.',
        response: view('ImportCommitView'),
      },
    ],
    errors: ['forbidden', 'notFound', 'importNotReady', 'validation'],
  })
  async commit(
    @Req() req: Request,
    @Param('importId') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ImportCommitView> {
    const input = parse(commitImportSchema, body, COULD_NOT_COMMIT)
    const { status, view: answer } = await this.commits.commit(contextOf(req), id, input)
    res.status(status)
    return answer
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

  @Delete(':importId')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write', 'content:publish')
  @ApiRoute({
    id: 'import.abort',
    summary: 'Abort a staged import',
    description:
      'Deletes the staged rows and every byte this import put in the store. A file the ' +
      'project was already holding is never touched — those bytes belong to a row that ' +
      'exists and that this import did not write. Refused with 409 while a commit of ' +
      'this project is in flight, because the rows and objects this would delete are ' +
      'the ones that commit is working from; retry when it has finished. An import nobody ' +
      'aborts is swept once no commit of the project is running, usually within the hour.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'importId'],
    status: 204,
    responseDescription: 'The staged import and its bytes are gone.',
    errors: ['forbidden', 'notFound', 'importBusy'],
  })
  async abort(@Req() req: Request, @Param('importId') id: string): Promise<void> {
    await this.imports.abort(contextOf(req), id)
  }
}

/** The body as the schema says it is, or a 422 under the route's heading. */
function parse<T>(schema: ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data
}
