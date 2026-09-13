import { Body, Controller, Delete, Get, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { EnvironmentDeletionService } from './environment-deletion.service'
import { environmentKey, environmentName } from './environment-key'
import { EnvironmentsService } from './environments.service'
import {
  toEnvironmentDetailView,
  toEnvironmentView,
  type EnvironmentDeletion,
  type EnvironmentDetailView,
  type EnvironmentView,
} from './views'

/**
 * The key and the name, from the one module that defines them.
 *
 * `POST /projects` writes environments too, and a rule that lived here would
 * be a rule that route had to copy — so a key this one refuses is a key that
 * one refuses, by construction rather than by review.
 */
const createEnvironmentSchema = z.object({
  key: environmentKey,
  name: environmentName,
})

@Controller('api/v1/projects/:project/environments')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('environments')
export class EnvironmentsController {
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly deletion: EnvironmentDeletionService,
  ) {}

  @Get()
  @RequireRole('viewer')
  @ApiRoute({
    id: 'environments.list',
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
  @ApiRoute({
    id: 'environments.create',
    summary: 'Create an environment',
    description:
      'Owners only. An environment is part of the project’s shape rather than its ' +
      'content, and every one of them is another copy for editors to keep in step. ' +
      'Never the default — that is decided when the project is created.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createEnvironmentSchema,
    status: 201,
    response: view('EnvironmentView'),
    responseDescription: 'The environment that was created.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = createEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        'Could not create the environment.',
      )
    }
    const created = await this.environments.create(
      projectOf(req)._id.toString(),
      parsed.data.key,
      parsed.data.name,
    )
    return toEnvironmentView(created)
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
