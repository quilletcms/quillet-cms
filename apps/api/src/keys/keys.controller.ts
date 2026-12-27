import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Types } from 'mongoose'
import { z } from 'zod'
import { keyGroupSchema, noSuchGroup } from '../access/inputs'
import { actorRef } from '../auth/actor'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { KeysService } from './keys.service'
import { NotRevokedException } from './not-revoked'
import { KEY_KINDS, SCOPES } from './scopes'
import { toKeyView, type KeyView, type MintedKeyView } from './views'

const COULD_NOT_CREATE = 'Could not create the API key.'
const COULD_NOT_MOVE = 'Could not change the key’s access group.'

const createKeySchema = z.object({
  name: z
    .string('Enter a name.')
    .trim()
    .min(1, 'Enter a name.')
    .max(64, 'Use at most 64 characters.'),
  kind: z.enum(KEY_KINDS, `Choose one of: ${KEY_KINDS.join(', ')}.`),
  scopes: z
    .array(z.enum(SCOPES, `Choose from: ${SCOPES.join(', ')}.`))
    .min(1, 'Choose at least one scope.')
    .refine((scopes) => new Set(scopes).size === scopes.length, 'List each scope only once.'),
  // The environment's key, as it appears in a URL — never its id, which is an
  // internal detail no client should have to know.
  env: z.string('Enter an environment key.').trim().toLowerCase().optional(),
  // Parsed rather than pattern-matched: the question is whether it names a
  // moment, and whether that moment is still ahead. A key that expired before
  // it was minted is a mistake, never an intention.
  expiresAt: z
    .string('Enter an expiry date.')
    .refine(
      (value) => !Number.isNaN(Date.parse(value)),
      'Use an ISO 8601 date, such as 2030-01-31T00:00:00Z.',
    )
    .refine((value) => Date.parse(value) > Date.now(), 'Choose a date in the future.')
    .optional(),
  // The access group by name, as every route names a group. Delivery keys only.
  group: z.string('Enter a group name.').optional(),
})

/**
 * Minting, listing, moving and revoking a project's API keys.
 *
 * Owners only, every one. Minting hands out access, and so does moving a key
 * into an access group, and so does listing: the
 * names and last-used times of a project's keys are a map of its automation,
 * which is exactly what somebody deciding where to attack it would ask for.
 */
@Controller('api/v1/projects/:project/keys')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('keys')
export class KeysController {
  constructor(
    private readonly keys: KeysService,
    private readonly environments: EnvironmentsService,
  ) {}

  @Get()
  @RequireRole('owner')
  @ApiRoute({
    id: 'keys.list',
    summary: 'List a project’s API keys',
    description:
      'Owners only. Listing hands out access as surely as minting does: the names ' +
      'and last-used times of a project’s keys are a map of its automation.',
    auth: [SESSION_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('KeyView'),
    responseDescription: 'Every key of the project, revoked ones included, without secrets.',
    errors: ['forbidden', 'notFound'],
  })
  async list(@Req() req: Request): Promise<KeyView[]> {
    const projectId = projectOf(req)._id.toString()
    const [keys, environments] = await Promise.all([
      this.keys.list(projectId),
      this.environments.list(projectId),
    ])
    const envKeys = keyByEnvironmentId(environments)
    const groupNames = groupNameById(projectOf(req))
    return keys.map((key) => toKeyView(key, envKeys, groupNames))
  }

  /** The only response that ever carries the secret. */
  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'keys.create',
    summary: 'Mint an API key',
    description:
      'Owners only, and the only response that ever carries the secret. A ' +
      '`delivery` key needs an `env` and is confined to `/d/v1`; a `cli` key ' +
      'works against the management API — across every environment, or bound ' +
      'to the one named in `env`. A `delivery` key may name an access `group`, whose ' +
      'limited content it then reads; with none it reads public content only.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createKeySchema,
    status: 201,
    response: view('MintedKeyView'),
    responseDescription: 'The new key, with its secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<MintedKeyView> {
    const parsed = createKeySchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_CREATE)
    }

    const project = projectOf(req)
    const projectId = project._id.toString()
    const environments = await this.environments.list(projectId)
    const envId = this.resolveEnvironment(environments, parsed.data.env)
    const groupId = resolveGroup(project, parsed.data.group ?? null, COULD_NOT_CREATE)

    const { key, secret } = await this.keys.mint(projectId, {
      name: parsed.data.name,
      kind: parsed.data.kind,
      scopes: parsed.data.scopes,
      envId,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
      groupId,
    })
    return {
      ...toKeyView(key, keyByEnvironmentId(environments), groupNameById(project)),
      secret,
    }
  }

  /** Moving a delivery key between access groups. The credential itself never changes. */
  @Patch(':keyId')
  @RequireRole('owner')
  @ApiRoute({
    id: 'keys.update',
    summary: 'Move a delivery key to another access group',
    description:
      'Owners only. `group` names one of the project’s access groups, or is `null` for ' +
      'none, which reads public content only. The `keyId` and the secret stay the same, so ' +
      'the site holding the key keeps working. A revoked key cannot change group, and only ' +
      'a `delivery` key belongs to one.',
    auth: [SESSION_AUTH],
    params: ['project', 'keyId'],
    body: keyGroupSchema,
    status: 200,
    response: view('KeyView'),
    responseDescription: 'The key, in its new group, without its secret.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(
    @Req() req: Request,
    @Param('keyId') keyId: string,
    @Body() body: unknown,
  ): Promise<KeyView> {
    const parsed = keyGroupSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_MOVE)
    }
    if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    const project = projectOf(req)
    const projectId = project._id.toString()
    const groupId = resolveGroup(project, parsed.data.group, COULD_NOT_MOVE)
    const key = await this.keys.setGroup(projectId, keyId, groupId, actorRef(req.actor))
    if (!key) throw new NotFoundException('No such API key.')
    const environments = await this.environments.list(projectId)
    return toKeyView(key, keyByEnvironmentId(environments), groupNameById(project))
  }

  @Delete(':keyId')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'keys.revoke',
    summary: 'Revoke an API key',
    description:
      'Owners only, and idempotent: revoking an already-revoked key succeeds. The ' +
      'row stays, so the key remains in the list with a `revokedAt`.',
    auth: [SESSION_AUTH],
    params: ['project', 'keyId'],
    status: 204,
    responseDescription: 'The key no longer authenticates anything.',
    errors: ['forbidden', 'notFound'],
  })
  async revoke(@Req() req: Request, @Param('keyId') keyId: string): Promise<void> {
    const revoked = await this.keys.revoke(projectOf(req)._id.toString(), keyId)
    if (!revoked) throw new NotFoundException('No such API key.')
  }

  /**
   * The second step, for a key that has already taken the first. A revoked key
   * stays in the list as evidence; this is how an owner decides the evidence
   * has served its purpose.
   */
  @Post(':keyId/remove')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'keys.remove',
    summary: 'Remove a revoked API key',
    description:
      'Owners only. Deletes the row of a key that has already been revoked, so it ' +
      'leaves the list for good; a key that still works is refused with `not_revoked` ' +
      '— revoke it first. Nothing else changes: the key was already answering 401.',
    auth: [SESSION_AUTH],
    params: ['project', 'keyId'],
    status: 204,
    responseDescription: 'The key is gone from the project.',
    errors: ['forbidden', 'notFound', 'notRevoked'],
  })
  async remove(@Req() req: Request, @Param('keyId') keyId: string): Promise<void> {
    const outcome = await this.keys.remove(projectOf(req)._id.toString(), keyId)
    if (outcome === 'missing') throw new NotFoundException('No such API key.')
    if (outcome === 'live') throw new NotRevokedException()
  }

  /**
   * The environment id a requested key names. A 422 rather than a 404 because
   * `env` is a field of the submitted form, and the dashboard has an input to
   * put the message under.
   */
  private resolveEnvironment(
    environments: EnvironmentDocument[],
    key: string | undefined,
  ): Types.ObjectId | null {
    if (key === undefined) return null
    const found = environments.find((environment) => environment.key === key)
    if (!found) {
      throw new FieldValidationException(
        { env: 'This project has no environment with that key.' },
        COULD_NOT_CREATE,
      )
    }
    return found._id
  }
}

/**
 * The id of the access group `name` names, or `null` for none. A 422 on
 * `group` for a name the project has no group by, for the reason
 * `resolveEnvironment` gives.
 */
function resolveGroup(
  project: ProjectDocument,
  name: string | null,
  message: string,
): Types.ObjectId | null {
  if (name === null) return null
  const group = (project.accessGroups ?? []).find((one) => one.name === name)
  if (!group) throw new FieldValidationException({ group: noSuchGroup(name) }, message)
  return group._id
}

function groupNameById(project: ProjectDocument): Map<string, string> {
  return new Map((project.accessGroups ?? []).map((group) => [group._id.toString(), group.name]))
}

function keyByEnvironmentId(environments: EnvironmentDocument[]): Map<string, string> {
  return new Map(environments.map((environment) => [environment._id.toString(), environment.key]))
}
