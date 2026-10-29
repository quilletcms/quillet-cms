import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import { z } from 'zod'
import {
  FieldValidationException,
  zodToFields,
  type FieldErrors,
} from '../../common/errors/field-error'
import { ApiResource, ApiRoute } from '../../openapi/api-route.decorator'
import { view } from '../../openapi/components'
import { RateLimitGuard } from '../guards/rate-limit.guard'
import { OAuthClientsService } from './oauth-clients.service'
import { redirectHostOf, redirectUriProblem } from './redirect-uri'
import type { OAuthClientView } from './views.schema'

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
 * Every field error filed under the top-level field it belongs to.
 *
 * A non-string element is reported by zod at `redirect_uris.0`; a client set
 * `redirect_uris`, and that is the one field this route's 422 promises to name.
 */
function byTopLevelField(fields: FieldErrors): FieldErrors {
  const out: FieldErrors = {}
  for (const [path, message] of Object.entries(fields)) {
    const field = path.split('.')[0]
    if (!(field in out)) out[field] = message
  }
  return out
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
  constructor(private readonly clients: OAuthClientsService) {}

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
      'or `[::1]`, or an app scheme written as reverse DNS, never carries a fragment, and is ' +
      'written the way a URL parser writes it back (`https://claude.ai` may omit the root slash). ' +
      'A client unused for 90 days is deleted.',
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
}
