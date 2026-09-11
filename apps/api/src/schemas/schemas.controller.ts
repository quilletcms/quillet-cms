import { Controller, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { BAD_SCHEMA_NAME, isValidSchemaName } from './schema-key'
import { COULD_NOT_VALIDATE, SchemaValidationService } from './schema-validation.service'
import type { SchemaMode } from './schemas.service'
import type { ValidateResponse } from './views'

const validateQuerySchema = z.object({
  mode: z
    .enum(['current', 'published'], 'Choose one of: current, published.')
    .optional()
    .meta({
      description:
        'Which version of the schema *and* of each document to read. `current` ' +
        'reports on the drafts an editor is working on; `published` reports on what ' +
        'delivery is serving. Defaults to `current`.',
    }),
})

/**
 * The one route a schema has of its own.
 *
 * Everything else about a schema is a document operation — it is written,
 * versioned, published and pushed through the content routes like anything else
 * (§2.1) — so this controller holds the single action that is not: "tell me
 * which documents this schema no longer describes".
 *
 * It is declared by `DocumentsModule` rather than by `SchemasModule`. The
 * action has to resolve a folder-inherited binding, which means `FoldersService`,
 * and `DocumentsModule` already imports `SchemasModule` for the write path —
 * so the alternative is a `forwardRef` between the two, which is a cycle with a
 * decorator on it rather than a design.
 *
 * `viewer` and `content:read`: it reads content and writes nothing at all.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('schemas')
export class SchemasController {
  constructor(private readonly validation: SchemaValidationService) {}

  @Post('schemas/:name/validate')
  // 200 rather than Nest's default 201 for a `POST`: nothing was created, and
  // nothing was changed either — `POST` is here because the work is a job with
  // a cost rather than a resource with a URL.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'schemas.validate',
    summary: 'Check every document against a schema',
    description:
      'Reports, never writes. Changing a schema does not retro-check the documents ' +
      'under it — only a save refuses a body — so this is how an author sees what a ' +
      'change would cost before anybody tries to publish it. At most 500 documents, ' +
      'in key order. A folder-inherited binding cannot be expressed as a query, so the ' +
      'documents are found by scanning the first 2000 json keys of the environment and ' +
      'resolving each one’s folder settings: an environment larger than that may not be ' +
      'reported in full.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'name'],
    query: validateQuerySchema,
    status: 200,
    response: view('ValidateResponse'),
    responseDescription: 'One entry per document the schema is in force for.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async validate(
    @Req() req: Request,
    @Param('name') name: string,
    @Query() query: unknown,
  ): Promise<ValidateResponse> {
    if (!isValidSchemaName(name)) {
      throw new FieldValidationException({ name: BAD_SCHEMA_NAME }, COULD_NOT_VALIDATE)
    }
    const parsed = validateQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_VALIDATE)
    }
    const mode: SchemaMode = parsed.data.mode ?? 'current'
    return this.validation.validateAll(contextOf(req), name, mode)
  }
}
