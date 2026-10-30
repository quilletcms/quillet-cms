import { Injectable } from '@nestjs/common'
import type { ZodType } from 'zod'
import { z } from 'zod'
import {
  FieldValidationException,
  zodToFields,
  type FieldErrors,
} from '../../common/errors/field-error'
import { ConfigService } from '../../config/config.module'
import { mcpResourceUrl } from '../../mcp/mcp-urls'
import { bearerOf, bearerTokenCredentials } from '../guards/personal-token.guard'
import {
  TOKEN_LIFETIMES,
  PersonalTokensService,
  type TokenLifetime,
} from '../personal-tokens/personal-tokens.service'
import { AuthorizationCodesStore } from './authorization-codes.store'
import type { OAuthClientDocument } from './oauth-client.schema'
import { OAuthClientsService } from './oauth-clients.service'
import { OAuthError } from './oauth-error'
import { verifierMatches } from './pkce'
import { USER_SCOPE_TO_SCOPE, inScopeOrder, userScopeOf, type UserScope } from './user-scopes'
import type { OAuthTokenView } from './views.schema'

/** The banner over a refused authorization request; the fields say what was wrong. */
export const REQUEST_REFUSED = 'This sign-in request cannot be approved.'

const NO_SUCH_CLIENT =
  'No app with this client id is registered here. Start the connection again from the app.'
const FOREIGN_REDIRECT = 'This redirect URI is not one the app registered.'
const FOREIGN_RESOURCE = 'This installation does not serve that resource.'

const NOT_A_FORM = 'Send the request as application/x-www-form-urlencoded.'
const GRANT_TYPE_REQUIRED = 'Name the grant_type.'
const ONLY_AUTHORIZATION_CODE = 'Only the authorization_code grant is supported.'
const BAD_CODE = 'The code is unknown, expired or already used.'
const OTHER_CLIENT = 'The code was issued to another client.'
const OTHER_REDIRECT = 'The redirect_uri is not the one the code was issued for.'
const BAD_VERIFIER = 'The code_verifier does not match the code_challenge.'
const CLIENT_GONE = 'No app with this client id is registered here.'
const TOKEN_REQUIRED = 'Name the token to revoke.'

const DAY_SECONDS = 86_400

/**
 * The parameters of an authorization request every check below reads — what
 * the `GET` and the `POST` of `/oauth/authorize` share. The controller's
 * schemas are wider; these are the fields this service depends on.
 */
export type AuthorizeParams = {
  client_id: string
  redirect_uri: string
  code_challenge: string
  state?: string
  resource?: string
}

/** What an approval adds to the request: the scopes left ticked and the lifetime chosen. */
export type ApproveParams = AuthorizeParams & {
  scopes: UserScope[]
  expiresIn: TokenLifetime | null
}

/**
 * The token request's fields once `grant_type` is known to be the one this
 * server has (RFC 6749 §4.1.3). Strings, each once: a repeated field arrives
 * from the form parser as an array, which RFC 6749 §3.2 says to refuse.
 */
const codeExchangeSchema = z.object({
  code: z.string().min(1),
  code_verifier: z.string().min(1),
  redirect_uri: z.string().min(1),
  client_id: z.string().min(1),
})

/**
 * Quillet as an OAuth 2.1 authorization server (design §5.3, §5.4): checking
 * an authorization request, approving it into a one-time code, trading the
 * code for a token, and revoking a token a client is done with.
 *
 * What it issues is not a new kind of credential. An approval ends in
 * `PersonalTokensService.mint` with scopes and a client id on it, so an
 * assistant's token is a row on the person's Connected apps page — listed,
 * revoked and expired exactly as one minted by hand.
 */
@Injectable()
export class OAuthServerService {
  constructor(
    private readonly clients: OAuthClientsService,
    private readonly codes: AuthorizationCodesStore,
    private readonly tokens: PersonalTokensService,
    private readonly config: ConfigService,
  ) {}

  /**
   * `input` parsed by `schema` and checked against the registered client, or a
   * 422 naming every field that failed — and never a redirect (§5.3), because
   * the redirect URI may be the very thing that failed.
   *
   * The checks the schema cannot make need the database or the configuration:
   * the client exists, the redirect URI is one it registered — compared as the
   * exact string, so `https://Claude.ai/cb` and `https://claude.ai/cb/` are
   * different URIs — and the `resource`, when there is one, is an MCP endpoint
   * of this installation. Each runs when its own field was well formed, even
   * if another was not, so one answer names everything there is to fix.
   *
   * The `GET` the approval page makes and the `POST` its Approve button makes
   * both come through here, so nothing the page showed as valid can be
   * approved on different terms, and nothing changed between the two can slip
   * past the second look.
   */
  async validRequest<T extends AuthorizeParams>(
    schema: ZodType<T>,
    input: unknown,
  ): Promise<{ params: T; client: OAuthClientDocument }> {
    const parsed = schema.safeParse(input)
    const fields: FieldErrors = parsed.success ? {} : byTopLevelField(zodToFields(parsed.error))
    const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<
      string,
      unknown
    >
    const wellFormed = (field: string): string | null =>
      !(field in fields) && typeof raw[field] === 'string' ? raw[field] : null

    let client: OAuthClientDocument | null = null
    const clientId = wellFormed('client_id')
    if (clientId !== null) {
      client = await this.clients.byId(clientId)
      if (!client) fields.client_id = NO_SUCH_CLIENT
    }
    const redirectUri = wellFormed('redirect_uri')
    if (client && redirectUri !== null && !client.redirectUris.includes(redirectUri)) {
      fields.redirect_uri = FOREIGN_REDIRECT
    }
    const resource = wellFormed('resource')
    if (resource !== null && !this.servesResource(resource)) fields.resource = FOREIGN_RESOURCE

    if (!parsed.success || !client || Object.keys(fields).length > 0) {
      throw new FieldValidationException(fields, REQUEST_REFUSED)
    }
    return { params: parsed.data, client }
  }

  /**
   * Approves `input` for `userId` and answers where to send the browser: the
   * registered redirect URI with a one-time `code` and, when the client sent
   * one, its `state`, untouched.
   *
   * Nothing is minted yet. The code carries the decision — the person, the
   * scopes they left ticked, the lifetime they chose — bound to the client,
   * the redirect URI and the PKCE challenge, for two minutes; the token comes
   * into being only when the client proves, with the verifier, that it is the
   * one that asked. The client is `touch`ed here, because an approval is what
   * "in use" means for a client and what keeps its registration alive.
   */
  async approve<T extends ApproveParams>(
    userId: string,
    schema: ZodType<T>,
    input: unknown,
  ): Promise<string> {
    const { params, client } = await this.validRequest(schema, input)
    const code = await this.codes.issue({
      clientId: client.clientId,
      redirectUri: params.redirect_uri,
      codeChallenge: params.code_challenge,
      userId,
      scopes: inScopeOrder(params.scopes).map((scope) => USER_SCOPE_TO_SCOPE[scope]),
      lifetime: params.expiresIn,
      resource: params.resource ?? null,
    })
    this.clients.touch(client)
    return withQuery(params.redirect_uri, { code, state: params.state })
  }

  /**
   * The token endpoint (RFC 6749 §4.1.3, design §5.4): a code and its PKCE
   * verifier in, a personal token out.
   *
   * Everything about the request's *shape* is refused before the code is
   * read, so a client that sent JSON, or forgot a field, can correct itself
   * and try the same code again. From the moment the code is read it is spent
   * — one `GETDEL`, whatever follows — so a code presented with the wrong
   * client, redirect URI or verifier cannot be tried a second time with a
   * better guess. Each of those is `invalid_grant`, as RFC 6749 §5.2 files
   * them; a client whose registration has gone since the approval is
   * `invalid_client`.
   *
   * The token's name and app are the client's name as it stands now, its
   * scopes and lifetime what the person approved; nothing the client sends
   * here can change either. The client is `touch`ed here too: a redeemed code
   * is the client in use, and from now on it is kept alive by the token's own
   * use (`PersonalTokensService.recordUse`).
   */
  async exchange(body: unknown, isForm: boolean): Promise<OAuthTokenView> {
    if (!isForm) throw new OAuthError('invalid_request', NOT_A_FORM)
    const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<
      string,
      unknown
    >
    if (fields.grant_type === undefined) {
      throw new OAuthError('invalid_request', GRANT_TYPE_REQUIRED)
    }
    if (fields.grant_type !== 'authorization_code') {
      throw new OAuthError('unsupported_grant_type', ONLY_AUTHORIZATION_CODE)
    }
    const parsed = codeExchangeSchema.safeParse(fields)
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] ?? 'code')
      throw new OAuthError('invalid_request', `Send ${field} once, as text.`)
    }
    const { code, code_verifier, redirect_uri, client_id } = parsed.data

    const grant = await this.codes.consume(code)
    if (!grant) throw new OAuthError('invalid_grant', BAD_CODE)
    if (grant.clientId !== client_id) throw new OAuthError('invalid_grant', OTHER_CLIENT)
    if (grant.redirectUri !== redirect_uri) throw new OAuthError('invalid_grant', OTHER_REDIRECT)
    if (!verifierMatches(code_verifier, grant.codeChallenge)) {
      throw new OAuthError('invalid_grant', BAD_VERIFIER)
    }
    const client = await this.clients.byId(client_id)
    if (!client) throw new OAuthError('invalid_client', CLIENT_GONE)

    const { token, secret } = await this.tokens.mint(grant.userId, client.name, grant.lifetime, {
      app: client.name,
      scopes: grant.scopes,
      clientId: client.clientId,
    })
    this.clients.touch(client)
    return {
      access_token: bearerOf(token.tokenId, secret),
      token_type: 'Bearer',
      ...(grant.lifetime ? { expires_in: TOKEN_LIFETIMES[grant.lifetime] * DAY_SECONDS } : {}),
      scope: grant.scopes
        .map(userScopeOf)
        .filter((scope) => scope !== null)
        .join(' '),
    }
  }

  /**
   * Revocation (RFC 7009, design §5.4): what a client calls when the person
   * disconnects it on the client's side.
   *
   * Holding the token is the authority to revoke it — the same proof that
   * lets it be used — so it is verified exactly as a request bearing it would
   * be, and only the row it verifies as is revoked. Anything else — a token
   * that is unknown, revoked, expired, wrong, or not a token at all — is
   * answered the same way, as the RFC asks, so this endpoint cannot be used to
   * learn whether a string ever was a token. Only a request that names no
   * token at all is refused, because that is a malformed request rather than
   * a token this server does not know.
   */
  async revoke(body: unknown, isForm: boolean): Promise<void> {
    if (!isForm) throw new OAuthError('invalid_request', NOT_A_FORM)
    const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<
      string,
      unknown
    >
    const value = fields.token
    if (typeof value !== 'string' || !value) throw new OAuthError('invalid_request', TOKEN_REQUIRED)

    const credentials = bearerTokenCredentials(`Bearer ${value}`)
    if (!credentials) return
    const token = await this.tokens.verify(credentials.keyId, credentials.secret)
    if (token) await this.tokens.revoke(token.userId.toString(), token._id.toString())
  }

  /**
   * Whether `resource` names an MCP endpoint of this installation (§5.1): its
   * own `${BASE_URL}/mcp`, or one `MCP_RESOURCE_URLS` lists. Compared as a
   * string, as a client compares it — `/mcp/` is a different resource.
   */
  private servesResource(resource: string): boolean {
    const { baseUrl, mcp } = this.config.get()
    return resource === mcpResourceUrl(baseUrl) || mcp.resourceUrls.includes(resource)
  }
}

/**
 * Every field error filed under the top-level field it belongs to.
 *
 * Zod reports a problem inside a list at its index — `redirect_uris.0`,
 * `scopes.1` — and the field a client or a form set is the list itself: a
 * registration's 422 promises to name `redirect_uris`, and the approval page
 * draws `scopes` as one group of checkboxes. The first message wins.
 */
export function byTopLevelField(fields: FieldErrors): FieldErrors {
  const out: FieldErrors = {}
  for (const [path, message] of Object.entries(fields)) {
    const field = path.split('.')[0]
    if (!(field in out)) out[field] = message
  }
  return out
}

/**
 * `uri` with `values` appended to its query, leaving what is already there
 * exactly as registered.
 *
 * Not through `URL.searchParams`, which re-serialises the whole query on any
 * change — `?a=b%20c` comes back as `?a=b+c` — and a client matching its own
 * callback would see a URI it never registered. A redirect URI never has a
 * fragment (registration refuses one), so the query is the end of the string.
 */
function withQuery(uri: string, values: Record<string, string | undefined>): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) query.append(name, value)
  }
  const separator = !uri.includes('?') ? '?' : uri.endsWith('?') || uri.endsWith('&') ? '' : '&'
  return `${uri}${separator}${query.toString()}`
}
