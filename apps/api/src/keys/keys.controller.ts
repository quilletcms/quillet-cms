import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Types } from 'mongoose'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { KeysService } from './keys.service'
import { NotRevokedException } from './not-revoked'
import { KEY_KINDS, SCOPES } from './scopes'
import { toKeyView, type KeyView, type MintedKeyView } from './views'

const COULD_NOT_CREATE = 'Could not create the API key.'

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
})

/**
 * Minting, listing and revoking a project's API keys.
 *
 * Owners only, all three. Minting hands out access, and so does listing: the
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
    return keys.map((key) => toKeyView(key, envKeys))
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
      'to the one named in `env`.',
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

    const projectId = projectOf(req)._id.toString()
    const environments = await this.environments.list(projectId)
    const envId = this.resolveEnvironment(environments, parsed.data.env)

    const { key, secret } = await this.keys.mint(projectId, {
      name: parsed.data.name,
      kind: parsed.data.kind,
      scopes: parsed.data.scopes,
      envId,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
    })
    return { ...toKeyView(key, keyByEnvironmentId(environments)), secret }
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

function keyByEnvironmentId(environments: EnvironmentDocument[]): Map<string, string> {
  return new Map(environments.map((environment) => [environment._id.toString(), environment.key]))
}
