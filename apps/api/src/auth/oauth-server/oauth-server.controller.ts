import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../../common/errors/field-error'
import { ApiResource, ApiRoute } from '../../openapi/api-route.decorator'
import { view } from '../../openapi/components'
import { SESSION_AUTH } from '../../openapi/security'
import { RateLimitGuard } from '../guards/rate-limit.guard'
import { NOT_SIGNED_IN, SessionGuard } from '../guards/session.guard'
import { TOKEN_LIFETIME_CHOICES } from '../personal-tokens/personal-tokens.service'
import { OAuthClientsService } from './oauth-clients.service'
import { OAuthServerService, byTopLevelField } from './oauth-server.service'
import { redirectHostOf, redirectUriProblem } from './redirect-uri'
import { USER_SCOPES, parseScopeParam } from './user-scopes'
import type {
  AuthorizeRedirectView,
  AuthorizeRequestView,
  OAuthClientView,
  OAuthRevokeView,
  OAuthTokenView,
} from './views.schema'

/**
 * What is removed from a client's name before it is stored: C0 and C1
 * controls, the line and paragraph separators, every format character, and
 * the Hangul fillers.
 *
 * The name is attacker-chosen and shown to a person deciding whether to trust
 * the app (design §5.2). A newline would break the sentence it sits in on the
 * approval page; a right-to-left override would let `Claude\u202Eevil` render
 * as something it does not say. Format characters (`\p{Cf}`: the bidirectional
 * controls, zero-width spaces and joiners, the word joiner, the soft hyphen)
 * and the four Hangul fillers draw nothing at all, so `Cla\u200Bude` passes for
 * `Claude` to the eye and not to a comparison, and a name made only of them
 * shows as a blank. Rendering it as text — which the dashboard always does —
 * stops markup; this stops the characters that lie without any. The price is
 * an emoji sequence held together by a zero-width joiner coming apart into its
 * pieces, which is a fair trade in a name.
 */
const NAME_CONTROLS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/gu

/** The longest name a client may register, after the controls are gone. */
const NAME_MAX = 64

/**
 * How many redirect URIs one client may register, and how long each may be.
 *
 * Neither is in the RFC; both are here because registration is public, and a
 * row anybody can create should not be allowed to be any size. Every known
 * client registers one or two.
 */
const REDIRECT_URIS_MAX = 10
const REDIRECT_URI_MAX_LENGTH = 2000

const NAME_NOT_TEXT = 'The client name has to be text.'
const REDIRECT_URIS_REQUIRED = 'List at least one redirect URI.'

/**
 * The registration request (RFC 7591 §2), as much of it as this server reads.
 *
 * `z.object`, not `strictObject`: the RFC has a client send whatever metadata
 * it likes — `grant_types`, `token_endpoint_auth_method`, `client_uri`, `scope`
 * — and the server registers what it supports and says so in the answer. A
 * client asking for a refresh grant is told it got `authorization_code`, not
 * refused.
 *
 * Every redirect URI is checked in one pass over the list so that the refusal
 * is filed under `redirect_uris` itself, which is the field a client set; the
 * message names the URI, since there may be several.
 */
const registerSchema = z.object({
  // Optional, as RFC 7591 has it: a client that sends none — or one that is
  // nothing but characters that draw nothing — is named by `fallbackName`. A
  // name that *is* sent is held to the cap rather than cut to it, so whoever
  // chose it learns the approval page would not show it whole.
  client_name: z
    .string(NAME_NOT_TEXT)
    .transform((name) => name.replace(NAME_CONTROLS, '').trim())
    .pipe(z.string().max(NAME_MAX, `Use at most ${NAME_MAX} characters for the client name.`))
    .nullish()
    .meta({
      description:
        `At most ${NAME_MAX} characters once control and invisible formatting characters ` +
        'are removed. Optional: without one, or with nothing visible left, the client is ' +
        'named after the host of its first redirect URI.',
    }),
  redirect_uris: z
    .array(z.string(), REDIRECT_URIS_REQUIRED)
    .min(1, REDIRECT_URIS_REQUIRED)
    .max(REDIRECT_URIS_MAX, `Register at most ${REDIRECT_URIS_MAX} redirect URIs.`)
    .superRefine((uris, ctx) => {
      for (const uri of uris) {
        const problem =
          uri.length > REDIRECT_URI_MAX_LENGTH
            ? `A redirect URI can be at most ${REDIRECT_URI_MAX_LENGTH} characters.`
            : redirectUriProblem(uri)
        if (problem) {
          ctx.addIssue({ code: 'custom', message: `${uri.slice(0, 200)}: ${problem}` })
          return
        }
      }
    }),
})

const CODE_CHALLENGE =
  'Send a code_challenge: the base64url SHA-256 of your code verifier, 43 characters.'
const S256_ONLY = 'Use PKCE with code_challenge_method=S256; plain is not accepted.'

/**
 * An authorization request's parameters (RFC 6749 §4.1.1 with PKCE, RFC 7636
 * §4.3, and `resource`, RFC 8707), as the approval page passes them on from
 * its own URL.
 *
 * `z.object`, not `strictObject`: a client may add parameters this server
 * does not read (`prompt`, `nonce`), and an approval page that refused them
 * would refuse the client. Everything checked here is checked on the shape
 * alone; whether the client and its redirect URI exist is
 * `OAuthServerService.validRequest`'s to say. The challenge is held to what
 * `S256` produces — 43 base64url characters — since that is the only method.
 */
const authorizeParamsSchema = z.object({
  client_id: z.string('Name the client.').min(1, 'Name the client.'),
  redirect_uri: z.string('Name the redirect URI.').min(1, 'Name the redirect URI.'),
  response_type: z.literal('code', 'Only response_type=code is supported.'),
  state: z
    .string('The state has to be text.')
    .optional()
    .meta({ description: 'Passed back untouched on the redirect.' }),
  code_challenge: z.string(CODE_CHALLENGE).regex(/^[A-Za-z0-9_-]{43}$/, CODE_CHALLENGE),
  code_challenge_method: z.literal('S256', S256_ONLY),
  scope: z
    .string('The scope has to be text.')
    .optional()
    .meta({
      description:
        `Space-separated, from ${USER_SCOPES.join(', ')}. Names this server does not ` +
        'know are ignored; nothing left means read.',
    }),
  resource: z
    .string('The resource has to be text.')
    .optional()
    .meta({
      description:
        'The MCP endpoint the token is for (RFC 8707): `${BASE_URL}/mcp` or one listed ' +
        'in `MCP_RESOURCE_URLS`.',
    }),
})

/**
 * The approval: the request again, re-validated in full, with what the person
 * decided — the scopes they left ticked, at least one, and the lifetime.
 *
 * The lifetime is one of the offered three and never `null`: a token minted by
 * hand may be made not to expire, deliberately, but one handed to somebody
 * else's app always does, so the approval page offers no "never" and the API
 * takes none.
 */
const approveSchema = authorizeParamsSchema.extend({
  scopes: z
    .array(
      z.enum(USER_SCOPES, `Choose from: ${USER_SCOPES.join(', ')}.`),
      'Tick at least one scope.',
    )
    .min(1, 'Tick at least one scope.'),
  expiresIn: z
    .enum(TOKEN_LIFETIME_CHOICES, `Choose one of: ${TOKEN_LIFETIME_CHOICES.join(', ')}.`)
    .meta({ description: 'How long the token lives. An app’s token always expires.' }),
})

/** The token request (RFC 6749 §4.1.3), as the document describes it. */
const tokenRequestSchema = z.object({
  grant_type: z.literal('authorization_code'),
  code: z.string(),
  code_verifier: z.string().meta({ description: 'The PKCE verifier, 43–128 characters.' }),
  redirect_uri: z.string().meta({ description: 'Exactly as sent to the authorization endpoint.' }),
  client_id: z.string(),
})

/** The revocation request (RFC 7009 §2.1), as the document describes it. */
const revokeRequestSchema = z.object({
  token: z.string().meta({ description: 'The access token, `qt_<id>.qs_<secret>`.' }),
  token_type_hint: z.string().optional().meta({ description: 'Ignored.' }),
})

/** The media type the token and revocation endpoints take, and nothing else. */
const FORM = 'application/x-www-form-urlencoded'

/**
 * What a client that sent no name is called: the host of its first redirect
 * URI, or the scheme of an app's own (`com.example.app:/oauth` is
 * `com.example.app`) — `redirectHostOf`, the same words the approval page puts
 * beside a name.
 *
 * Where the codes go is the one thing about a nameless client that is both
 * true and checked, and it is what the approval page would show beside a name
 * anyway. Capped like any name, since a host may be far longer. The URI has
 * passed `redirectUriProblem` by now, so it parses, and a host or scheme
 * carries no control characters to strip.
 */
function fallbackName(redirectUri: string): string {
  return redirectHostOf(redirectUri).slice(0, NAME_MAX)
}

/**
 * The authorization server's own routes, under `/api/v1/oauth` (design §5).
 *
 * Under `/api` so `SERVE_API` gates them with everything else the API serves,
 * and so the token endpoint sits beside the rest of what mints tokens.
 */
@Controller('api/v1/oauth')
@ApiResource('oauth')
export class OAuthServerController {
  constructor(
    private readonly clients: OAuthClientsService,
    private readonly server: OAuthServerService,
  ) {}

  /**
   * Dynamic client registration (RFC 7591), which is how an assistant that has
   * never seen this installation gets the `client_id` it starts the flow with.
   *
   * Public, because the client registering has nobody signed in yet — the
   * person appears at the approval step. Rate limited per address with the
   * auth budget, as account registration is, and its rows expire unused
   * (`OAUTH_CLIENT_TTL_SECONDS`), so being free to call is not the same as
   * being free to fill the database.
   */
  @Post('register')
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'oauth.register',
    summary: 'Register an OAuth client',
    description:
      'RFC 7591 dynamic client registration, for MCP assistants. Public and rate limited ' +
      'per address. Every client is public: no secret is issued, and PKCE (`S256`) is ' +
      'what binds a token request to the client that started the flow. Metadata other ' +
      'than `client_name` and `redirect_uris` is ignored, and the answer says what was ' +
      'registered; a client that sends no name is named after the host of its first ' +
      'redirect URI. A redirect URI must be `https`, `http` to `localhost`, `127.0.0.1` ' +
      'or `[::1]`, or an app’s own scheme (`com.example.app:`, `cursor:`; never `ws`, `wss`, ' +
      '`ftp`, `file`, `javascript`, `data`, `vbscript`, `blob` or `about`), never carries a ' +
      'fragment, and is written the way a URL parser writes it back (`https://claude.ai` may ' +
      'omit the root slash). A client unused for 90 days is deleted; a token issued to it ' +
      'being used counts as use.',
    auth: [],
    body: registerSchema,
    status: 201,
    response: view('OAuthClientView'),
    responseDescription: 'The client as registered.',
    errors: ['validation', 'rateLimited', 'unavailable'],
  })
  async register(@Body() body: unknown): Promise<OAuthClientView> {
    const parsed = registerSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        byTopLevelField(zodToFields(parsed.error)),
        'Could not register the client.',
      )
    }
    const { client_name, redirect_uris } = parsed.data
    const client = await this.clients.register({
      client_name: client_name || fallbackName(redirect_uris[0]),
      redirect_uris,
    })
    return {
      client_id: client.clientId,
      client_name: client.name,
      redirect_uris: [...client.redirectUris],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    }
  }

  /**
   * What the approval page asks before it shows anything (design §5.3): is
   * this a request that can be approved, and what should the person see?
   *
   * Session only, through `SessionGuard`, which reads the cookie and nothing
   * else — a connected app's bearer is not a way in (§10), and is answered
   * exactly as no credential is. A request that fails is a 422 naming each
   * field, for the page to show; it is never redirected, because the redirect
   * URI may be what failed.
   */
  @Get('authorize')
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'oauth.authorizeRequest',
    summary: 'Check an authorization request',
    description:
      'Session only: what the dashboard’s approval page calls with the query an MCP ' +
      'client sent it. Validates the client, the redirect URI (matched exactly against ' +
      'registration), PKCE (`S256` only) and the `resource`, and answers what to show: ' +
      'the client’s name — attacker-chosen, so text only — beside the host its codes go ' +
      'to, the scopes to pre-tick, and the lifetimes on offer. A request that fails is a ' +
      '422 per field and is never redirected.',
    auth: [SESSION_AUTH],
    query: authorizeParamsSchema,
    status: 200,
    response: view('AuthorizeRequestView'),
    responseDescription: 'The request is valid; this is what the approval page shows.',
    errors: ['validation'],
  })
  async authorizeRequest(@Query() query: unknown): Promise<AuthorizeRequestView> {
    const { params, client } = await this.server.validRequest(authorizeParamsSchema, query)
    return {
      client: { name: client.name, redirectHost: redirectHostOf(params.redirect_uri) },
      scopes: parseScopeParam(params.scope),
      lifetimes: [...TOKEN_LIFETIME_CHOICES],
    }
  }

  /**
   * The person's Approve: the request re-validated in full, then a one-time
   * code bound to all of it and to the person, and the redirect URI to send
   * the browser to with that code on it.
   *
   * Session only, and JSON only — the general parser is the only one on this
   * route — so a cross-site form cannot post it, and `SameSite=Lax` keeps the
   * cookie off a cross-site `fetch`: the same posture as every other
   * state-changing session route (§10). `no-store` because the answer holds a
   * code, however briefly it lives.
   */
  @Post('authorize')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  @ApiRoute({
    id: 'oauth.approve',
    summary: 'Approve an authorization request',
    description:
      'Session only. The authorization request’s parameters again, with the `scopes` the ' +
      'person left ticked (at least one) and the lifetime they chose. Re-validates ' +
      'everything `oauth.authorizeRequest` does and answers the registered redirect URI ' +
      'with a one-time `code`, valid for 120 seconds, and the client’s `state`. Nothing ' +
      'is minted until the client redeems the code with its PKCE verifier.',
    auth: [SESSION_AUTH],
    body: approveSchema,
    status: 200,
    response: view('AuthorizeRedirectView'),
    responseDescription: 'Where to send the browser.',
    errors: ['validation'],
  })
  async approve(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ): Promise<AuthorizeRedirectView> {
    res.setHeader('Cache-Control', 'no-store')
    const actor = req.actor
    // `SessionGuard` always leaves a session actor; this narrows the type and
    // turns a route mounted without it into a 401 rather than a crash.
    if (actor?.kind !== 'user') throw new UnauthorizedException(NOT_SIGNED_IN)
    const redirectTo = await this.server.approve(actor.userId, approveSchema, body)
    return { redirectTo }
  }

  /**
   * The token endpoint (RFC 6749 §4.1.3, design §5.4): what the client calls,
   * from anywhere, with the code and its verifier.
   *
   * Public — the code and the verifier are the credential — and rate limited
   * per address with the auth budget. Refusals are RFC 6749's own shape, which
   * is what an OAuth client reads; `no-store` on every answer, as §5.1 of that
   * RFC requires of one that may carry a token.
   */
  @Post('token')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'oauth.token',
    summary: 'Exchange an authorization code for a token',
    description:
      'RFC 6749 authorization-code grant with PKCE, as a form. Public and rate limited per ' +
      'address. The code is single-use, lives 120 seconds and is spent by the first request ' +
      'that presents it, right or wrong; `client_id` and `redirect_uri` must be the ones it ' +
      'was issued for and `code_verifier` must hash to its challenge. The token is a ' +
      'personal token named after the client, with the scopes and lifetime the person ' +
      'approved, sent as `Authorization: Bearer`. No refresh token: when it expires, run ' +
      'the flow again. Refusals are `400` with RFC 6749 `error` and `error_description`.',
    auth: [],
    consumes: FORM,
    body: tokenRequestSchema,
    status: 200,
    response: view('OAuthTokenView'),
    responseDescription: 'The access token.',
    errors: ['oauthError', 'payloadTooLarge', 'rateLimited', 'unavailable'],
  })
  async token(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ): Promise<OAuthTokenView> {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    return this.server.exchange(body, isForm(req))
  }

  /**
   * Revocation (RFC 7009): a client disconnecting itself. Public, because the
   * token is its own proof, and rate limited, because each call verifies a
   * secret against its hash.
   */
  @Post('revoke')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @ApiRoute({
    id: 'oauth.revoke',
    summary: 'Revoke a token',
    description:
      'RFC 7009 token revocation, as a form. Public and rate limited per address. A token ' +
      'that verifies is revoked at once, exactly as from the Connected apps page. The ' +
      'answer is the same `200` for a token that is unknown, already revoked, expired or ' +
      'not a token at all; only a request with no `token` is refused.',
    auth: [],
    consumes: FORM,
    body: revokeRequestSchema,
    status: 200,
    response: view('OAuthRevokeView'),
    responseDescription: 'Done, or there was nothing to do.',
    errors: ['oauthError', 'payloadTooLarge', 'rateLimited', 'unavailable'],
  })
  async revoke(@Req() req: Request, @Body() body: unknown): Promise<OAuthRevokeView> {
    await this.server.revoke(body, isForm(req))
    return {}
  }
}

/**
 * Whether the request arrived as a form — the only media type the token and
 * revocation endpoints take. `FormBodyMiddleware` leaves any other body to the
 * general parser, so a JSON body *is* parsed by the time it gets here, and is
 * refused by its type rather than accepted in a shape RFC 6749 does not allow.
 */
function isForm(req: Request): boolean {
  return Boolean(req.is(FORM))
}
