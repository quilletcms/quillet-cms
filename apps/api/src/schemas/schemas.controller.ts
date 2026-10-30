import { Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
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
import type { SchemasView, ValidateResponse } from './views'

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
 * The two routes a schema has of its own.
 *
 * Everything else about a schema is a document operation — it is written,
 * versioned, published and pushed through the content routes like anything else
 * (§2.1) — so this controller holds only the actions that are not: "what
 * schemas does this environment have, and how used are they", and "tell me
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

  @Get('schemas')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'schemas.list',
    connectedApp: true,
    summary: 'List the schemas of an environment',
    description:
      'One entry per schema document under `_schemas/`, in name order. `version` is ' +
      'the draft head and `publishedVersion` is what delivery serves — the gap between ' +
      'them is the "unpublished changes" an author acts on — and each is `null` when ' +
      'there is no such version. `documents` counts the json documents the schema is ' +
      'in force for, folder-inherited bindings included; a binding that lives in an ' +
      '`_index` body cannot be counted by a query, so it is found by the same scan the ' +
      'validate action uses, over the first 2000 json keys of the environment in key ' +
      'order. A larger environment under-reports the counts rather than costing a full ' +
      'walk for a listing. ' +
      '`_component` is reserved. When the API compiles a schema it adds ' +
      '`properties._component: { "const": "<the schema’s own name>" }` to the compiled ' +
      'copy — first, so the generated interface leads with it; never in `required`, so a ' +
      'body may omit it; on every schema it loads, not only the one being compiled. ' +
      'Stored bodies are untouched and `additionalProperties: false` is unaffected, ' +
      'because the property is in `properties`. A body that carries it must name the ' +
      'schema it is being checked against. That is what makes a block list’s `oneOf` ' +
      'decidable where two components have the same shape, and what gives the generated ' +
      'types a discriminant. An embedded component’s body may carry it; a *group* — an ' +
      'inline object with `properties` of its own — may not, because a group is not a ' +
      'component and has no name, which is how a reader tells the two apart. ' +
      '`title` is the draft body’s root `title`, the document’s `title` where the body ' +
      'has none, and `null` where neither does; `fields` counts the root properties; ' +
      '`embeds` names the components this one reaches by bare `$ref`, direct only and ' +
      'sorted, which is what makes a dependency visible before a delete is refused; ' +
      '`singleton` is `x-quillet.singleton`, and `page` is `x-quillet.page` — a ' +
      'component whose instances are pages, carrying SEO fields and a list of blocks.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('SchemasView'),
    responseDescription: 'Every schema of the environment, with its versions and usage.',
    errors: ['forbidden', 'notFound'],
  })
  async list(@Req() req: Request): Promise<SchemasView> {
    return this.validation.list(contextOf(req))
  }

  @Post('schemas/:name/validate')
  // 200 rather than Nest's default 201 for a `POST`: nothing was created, and
  // nothing was changed either — `POST` is here because the work is a job with
  // a cost rather than a resource with a URL.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'schemas.validate',
    connectedApp: true,
    summary: 'Check every document against a schema',
    description:
      'Reports, never writes. Changing a schema does not retro-check the documents ' +
      'under it — only a save refuses a body — so this is how an author sees what a ' +
      'change would cost before anybody tries to publish it. At most 500 documents, ' +
      'in key order. A folder-inherited binding cannot be expressed as a query, so the ' +
      'documents are found by scanning the first 2000 json keys of the environment and ' +
      'resolving each one’s folder settings: an environment larger than that may not be ' +
      'reported in full. ' +
      'A translation is reported against its resolved body, exactly as a save and a ' +
      'publish measure it, so an untranslated field is not a failure. ' +
      'Each entry carries the document’s `preview` — its stored label, derived on its ' +
      'last save — so this report doubles as the list of what exists.',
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
