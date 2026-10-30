import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { CloneService } from '../promotion/clone.service'
import { CloneRateLimitGuard } from '../promotion/promotion-rate-limit.guard'
import { EnvironmentDeletionService } from './environment-deletion.service'
import { environmentKey, environmentName } from './environment-key'
import { EnvironmentsService } from './environments.service'
import { COULD_NOT_SAVE_ENVIRONMENT, previewUrlInput } from './preview-url'
import {
  toEnvironmentDetailView,
  toEnvironmentView,
  type EnvironmentDeletion,
  type EnvironmentDetailView,
  type EnvironmentView,
} from './views'

/**
 * The key and the name, from the one module that defines them — and what the
 * environment starts with (§6).
 *
 * `POST /projects` writes environments too, and a rule that lived here would
 * be a rule that route had to copy — so a key this one refuses is a key that
 * one refuses, by construction rather than by review.
 */
const createEnvironmentSchema = z
  .object({
    key: environmentKey,
    name: environmentName,
    /** The key of an environment in this project; absent creates it empty. */
    cloneFrom: z.string('Name the environment to clone.').optional(),
    includeDrafts: z.boolean('Choose yes or no.').optional().default(false),
  })
  // There is no second route, because a cloned environment is created the way
  // any environment is and the difference is what it starts with (§6).
  .refine((body) => body.cloneFrom !== undefined || !body.includeDrafts, {
    path: ['includeDrafts'],
    message: 'Choose an environment to clone first.',
  })

/**
 * What may be changed about an environment that exists (§5).
 *
 * Both optional and neither defaulted: a `PATCH` naming one field must not
 * blank the other, and `.strictObject` so a body that misspells `previewURL`
 * is told rather than silently ignored.
 */
const updateEnvironmentSchema = z.strictObject({
  name: environmentName.optional(),
  previewUrl: previewUrlInput.optional(),
})

@Controller('api/v1/projects/:project/environments')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('environments')
export class EnvironmentsController {
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly deletion: EnvironmentDeletionService,
    private readonly cloning: CloneService,
  ) {}

  @Get()
  @RequireRole('viewer')
  @ApiRoute({
    id: 'environments.list',
    connectedApp: true,
    summary: 'List a project’s environments',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('EnvironmentView'),
    responseDescription: 'Every environment in the project, the default included.',
    errors: ['forbidden', 'notFound'],
  })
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
  // The promotion budget, and only when this call is a clone: a clone is a
  // promotion seen from another angle and shares its allowance (§10), while
  // creating an empty environment writes one row and has never been limited.
  @UseGuards(CloneRateLimitGuard)
  @ApiRoute({
    id: 'environments.create',
    summary: 'Create an environment',
    description:
      'Owners only. An environment is part of the project’s shape rather than its ' +
      'content, and every one of them is another copy for editors to keep in step. ' +
      'Never the default — that is decided when the project is created. ' +
      '`cloneFrom` names another environment of this project to start from: every ' +
      'document that is **published** there is copied in as version 1, already ' +
      'published here, and `includeDrafts` copies the draft head too — as a second ' +
      'version where it differs, and as the only version for a document that was ' +
      'never published. `includeDrafts` without `cloneFrom` is refused. A clone ' +
      'copies content and nothing else: `previewUrl` is per environment and is ' +
      'never copied, a translation’s review is not carried over, and the schema ' +
      'binding, references, assets and preview of every row are derived again from ' +
      'the body that landed. The environment appears only once the copy is ' +
      'complete, and a clone that fails leaves nothing behind. It shares the ' +
      'promotion rate limit, and it is recorded in this environment’s promotion ' +
      'trail as a `clone`.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createEnvironmentSchema,
    status: 201,
    response: view('EnvironmentView'),
    responseDescription: 'The environment that was created.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = createEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        'Could not create the environment.',
      )
    }
    const project = projectOf(req)
    const { key, name, cloneFrom, includeDrafts } = parsed.data
    if (cloneFrom === undefined) {
      return toEnvironmentView(await this.environments.create(project._id.toString(), key, name))
    }
    // Unreachable behind `ActorGuard`; a 401 rather than a crash if the route
    // ever loses it in a refactor, exactly as `contextOf` does it.
    const actor = req.actor
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    const source = await this.cloning.resolveSource(project._id.toString(), cloneFrom)
    return toEnvironmentView(
      await this.cloning.clone({ project, actor, role: req.membership?.role ?? null }, source, {
        key,
        name,
        includeDrafts,
      }),
    )
  }

  /**
   * `EnvironmentParamGuard` on the handler rather than the class: it resolves
   * `:env`, which the list and the create do not have. It is also what keys a
   * key to its own environment — `ProjectRoleGuard` deliberately leaves that
   * question to it — so both routes below reach the environment the same way
   * every content route does, and neither can forget the check by resolving
   * the key itself.
   */
  @Get(':env')
  @UseGuards(EnvironmentParamGuard)
  @RequireRole('viewer')
  @ApiRoute({
    id: 'environments.get',
    connectedApp: true,
    summary: 'Read an environment',
    description:
      'One environment, with how many live documents and unrevoked keys it holds — ' +
      'what a client names before asking whether to delete it. `documents` counts ' +
      'what the document listing counts: live rows in every locale, folder `_index` ' +
      'metadata excluded. Any member of the project may read it, as with the list; a ' +
      'key bound to one environment may only read that one.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('EnvironmentDetailView'),
    responseDescription: 'The environment and its counts.',
    errors: ['forbidden', 'notFound'],
  })
  async read(@Req() req: Request): Promise<EnvironmentDetailView> {
    const environment = environmentOf(req)
    return toEnvironmentDetailView(environment, await this.deletion.counts(environment))
  }

  /**
   * Owners only, like the create and the delete: an environment's name is on
   * every screen that names it, and its preview URL is an address the CMS
   * sends editors' browsers to.
   */
  @Patch(':env')
  @UseGuards(EnvironmentParamGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.update',
    summary: 'Update an environment',
    description:
      'Owners only. The name, the website preview URL, or both; a field left out is ' +
      'left as it is, and `previewUrl: null` clears it. The key and `isDefault` cannot ' +
      'be changed — the key is what published content is addressed by. `previewUrl` is ' +
      'held to the same address rule as a webhook URL, with the same sentences: ' +
      '`https://` unless the installation sets `WEBHOOK_ALLOW_HTTP`, no username or ' +
      'password, at most 2048 characters, and a host that resolves to a private address ' +
      'is refused unless the installation sets `WEBHOOK_ALLOW_PRIVATE_NETWORKS`. Quillet ' +
      'never requests the URL itself — the editor’s browser does — so the check is ' +
      'defence in depth rather than egress control.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    body: updateEnvironmentSchema,
    status: 200,
    response: view('EnvironmentView'),
    responseDescription: 'The environment as it now stands.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = updateEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_ENVIRONMENT)
    }
    return toEnvironmentView(await this.environments.patch(environmentOf(req), parsed.data))
  }

  /**
   * Owners only, and never `main`: an environment is what published content is
   * addressed by, and the one every project starts with is the one every
   * delivery URL, key and working copy assumes exists.
   */
  @Delete(':env')
  @UseGuards(EnvironmentParamGuard)
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.delete',
    summary: 'Delete an environment',
    description:
      'Owners only. Removes the environment and, in the same transaction, every ' +
      'document and version in it, and revokes every key bound to it — a revoked key ' +
      'stays in the key list with a `revokedAt` and, its environment being gone, ' +
      '`env: null` and `envDeleted: true` — which is what tells it apart from a key ' +
      'that was never bound to an environment. After the commit every cached delivery answer for the environment ' +
      'is retired. The project’s default environment cannot be deleted: 422 on `env`. ' +
      'The counts say what went: ' +
      '`documents` is every row removed — deleted-but-recoverable ones and folder ' +
      '`_index` metadata included — so it may exceed what `GET …/environments/{env}` ' +
      'counted.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('EnvironmentDeletion'),
    responseDescription: 'What was removed.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async remove(@Req() req: Request): Promise<EnvironmentDeletion> {
    return { deleted: await this.deletion.remove(environmentOf(req)) }
  }
}
