import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../../common/errors/field-error'
import { NotRevokedException } from '../../common/errors/not-revoked'
import { ApiResource, ApiRoute } from '../../openapi/api-route.decorator'
import { view, viewArray } from '../../openapi/components'
import { SESSION_AUTH } from '../../openapi/security'
import { ActorGuard } from '../guards/actor.guard'
import { NOT_SIGNED_IN } from '../guards/session.guard'
import {
  TOKEN_APPS,
  TOKEN_LIFETIME_CHOICES,
  PersonalTokensService,
} from './personal-tokens.service'
import { toPersonalTokenView, type MintedPersonalTokenView, type PersonalTokenView } from './views'

const COULD_NOT_CREATE = 'Could not create the token.'

/**
 * What a token is told when it tries to manage tokens.
 *
 * The one rule that reads `via` (design §4.3): a leaked token must not be able
 * to outlive its own revocation by minting a successor, so making and breaking
 * tokens is something only a browser session can do. It says what to do about
 * it, because the caller is a person at a terminal who can go and sign in.
 */
export const TOKEN_CANNOT_MANAGE_TOKENS =
  'A personal access token cannot manage tokens. Sign in to the dashboard to create or revoke one.'

const NO_SUCH_TOKEN = 'No such token.'

const createTokenSchema = z.object({
  name: z
    .string('Enter a name.')
    .trim()
    .min(1, 'Enter a name.')
    .max(64, 'Use at most 64 characters.'),
  // A closed set rather than a date: `expiresAt` is computed from this on the
  // server, so a client cannot mint itself a century by sending one. `null` is
  // "no expiry", spelled out so that choosing it is a choice rather than an
  // omission — though an absent field means the same thing.
  expiresIn: z
    .enum(TOKEN_LIFETIME_CHOICES, `Choose one of: ${TOKEN_LIFETIME_CHOICES.join(', ')}.`)
    .nullish(),
  // Which application the token is for, when it is for one: the Connected
  // apps page names it so the connection can be listed and cut off by itself.
  // Absent or `null` is a token for a terminal, which is what every token was
  // before the field existed.
  app: z.enum(TOKEN_APPS, `Choose one of: ${TOKEN_APPS.join(', ')}.`).nullish(),
})

/**
 * A person's own credentials for a terminal: list, mint, revoke.
 *
 * Behind `ActorGuard` rather than `SessionGuard` on purpose. A token reaching
 * these routes has to be *refused* with a sentence that explains itself, and a
 * session-only guard would answer 401 — indistinguishable from a token that had
 * been revoked, which is the one wrong thing to tell somebody holding a working
 * credential.
 */
@Controller('api/v1/auth/tokens')
@UseGuards(ActorGuard)
@ApiResource('auth')
export class PersonalTokensController {
  constructor(private readonly tokens: PersonalTokensService) {}

  @Get()
  @ApiRoute({
    id: 'auth.tokens',
    summary: 'List your personal access tokens',
    description:
      'Your own tokens, newest first, revoked ones included — a revoked token is the ' +
      'evidence of what a leaked credential could have touched. Session only: a token ' +
      'cannot manage tokens.',
    auth: [SESSION_AUTH],
    status: 200,
    response: viewArray('PersonalTokenView'),
    responseDescription: 'Every token you have minted, without secrets.',
    errors: ['forbidden'],
  })
  async list(@Req() req: Request): Promise<PersonalTokenView[]> {
    const userId = sessionUser(req)
    const tokens = await this.tokens.list(userId)
    return tokens.map(toPersonalTokenView)
  }

  /** The only response that ever carries the secret. */
  @Post()
  @ApiRoute({
    id: 'auth.createToken',
    summary: 'Mint a personal access token',
    description:
      'Session only, and the only response that ever carries the secret. The token ' +
      'authenticates as you, over HTTP basic as `tokenId:secret`, with every right you ' +
      'have in every project — for as long as it lives, which is why an expiry is worth ' +
      'choosing. It cannot mint further tokens. `app` names the AI assistant the token ' +
      'is for when it is minted as a connected app; left out, it is a token for a terminal.',
    auth: [SESSION_AUTH],
    body: createTokenSchema,
    status: 201,
    response: view('MintedPersonalTokenView'),
    responseDescription: 'The new token, with its secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<MintedPersonalTokenView> {
    const userId = sessionUser(req)
    const parsed = createTokenSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_CREATE)
    }

    // `undefined` from an absent field and `null` from an explicit one are the
    // same answer: no expiry.
    const { token, secret } = await this.tokens.mint(
      userId,
      parsed.data.name,
      parsed.data.expiresIn ?? null,
      parsed.data.app ?? null,
    )
    return { ...toPersonalTokenView(token), secret }
  }

  /**
   * The second step, for a token that has already taken the first. A revoked
   * token stays in the list as evidence; this is how its owner decides the
   * evidence has served its purpose.
   */
  @Post(':id/remove')
  @HttpCode(204)
  @ApiRoute({
    id: 'auth.removeToken',
    summary: 'Remove a revoked personal access token',
    description:
      'Session only. Deletes the row of a token that has already been revoked, so it ' +
      'leaves the list for good; a token that still works is refused with `not_revoked` ' +
      '— revoke it first. Nothing else changes: the token was already answering 401. ' +
      'Somebody else’s token is a 404, exactly as an id that never existed is.',
    auth: [SESSION_AUTH],
    params: ['tokenDbId'],
    status: 204,
    responseDescription: 'The token is gone from the list.',
    errors: ['forbidden', 'notFound', 'notRevoked'],
  })
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const outcome = await this.tokens.remove(sessionUser(req), id)
    if (outcome === 'missing') throw new NotFoundException(NO_SUCH_TOKEN)
    if (outcome === 'live') throw new NotRevokedException('token')
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiRoute({
    id: 'auth.revokeToken',
    summary: 'Revoke a personal access token',
    description:
      'Session only, and idempotent: revoking an already-revoked token succeeds. The row ' +
      'stays, so the token remains in the list with a `revokedAt`. Somebody else’s token ' +
      'is a 404, exactly as an id that never existed is.',
    auth: [SESSION_AUTH],
    params: ['tokenDbId'],
    status: 204,
    responseDescription: 'The token no longer authenticates anything.',
    errors: ['forbidden', 'notFound'],
  })
  async revoke(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const revoked = await this.tokens.revoke(sessionUser(req), id)
    if (!revoked) throw new NotFoundException(NO_SUCH_TOKEN)
  }
}

/**
 * The signed-in person, or a refusal — the session rule of design §4.3, in one
 * place so that a route added here later cannot quietly skip it.
 */
function sessionUser(req: Request): string {
  const actor = req.actor
  // The guard above always leaves an actor behind; this narrows the type and
  // turns a route accidentally mounted without it into a 401, not a crash.
  if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  // A project's API key is not a person at all, and has no tokens of its own
  // to manage — the same 403 says so.
  if (actor.kind !== 'user' || actor.via !== 'session') {
    throw new ForbiddenException(TOKEN_CANNOT_MANAGE_TOKENS)
  }
  return actor.userId
}
