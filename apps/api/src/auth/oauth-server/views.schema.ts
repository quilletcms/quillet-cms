import { z } from 'zod'
import { TOKEN_LIFETIME_CHOICES } from '../personal-tokens/personal-tokens.service'
import { USER_SCOPES } from './user-scopes'

/**
 * What `POST /oauth/register` answers: the client as registered (RFC 7591 §3.2.1).
 *
 * The three constant fields are the point of naming them. A client may *ask*
 * for a secret or a refresh grant; the answer is what it actually got — a
 * public client, the authorization-code grant, the code response — and a
 * conforming client adjusts to it rather than assuming its request was honoured.
 * Snake case because RFC 7591 names the fields; this is the one view whose
 * spelling belongs to somebody else's specification.
 */
export const oauthClientViewSchema = z
  .strictObject({
    client_id: z.string(),
    /** Control characters stripped and at most 64 characters; text, never markup. */
    client_name: z.string(),
    redirect_uris: z.array(z.string()),
    token_endpoint_auth_method: z.literal('none'),
    grant_types: z.array(z.literal('authorization_code')),
    response_types: z.array(z.literal('code')),
  })
  .meta({ description: 'An OAuth client registered for an MCP assistant. Public: no secret.' })

export type OAuthClientView = z.infer<typeof oauthClientViewSchema>

/**
 * What `GET /oauth/authorize` answers: a valid authorization request, as the
 * approval page shows it (design §5.3).
 *
 * `client.name` is attacker-chosen text — shown as text, never markup — so
 * `redirectHost` sits beside it: where the code will go is the one thing about
 * the client that was checked, and the anchor a person reads to tell Claude
 * from something calling itself Claude.
 */
export const authorizeRequestViewSchema = z
  .strictObject({
    client: z.strictObject({
      name: z.string(),
      /** The host of the redirect URI, or an app's own scheme (`com.example.app`). */
      redirectHost: z.string(),
    }),
    /** The scopes to pre-tick: what the request asked for that this server knows, Read when nothing. */
    scopes: z.array(z.enum(USER_SCOPES)),
    /** The lifetimes the person may choose from. */
    lifetimes: z.array(z.enum(TOKEN_LIFETIME_CHOICES)),
  })
  .meta({ description: 'A valid authorization request, as the approval page shows it.' })

export type AuthorizeRequestView = z.infer<typeof authorizeRequestViewSchema>

/** What `POST /oauth/authorize` answers: where to send the browser next. */
export const authorizeRedirectViewSchema = z
  .strictObject({
    /** The registered redirect URI with `code` and, when the client sent one, `state`. */
    redirectTo: z.string(),
  })
  .meta({ description: 'The approved request’s redirect URI, carrying a one-time code.' })

export type AuthorizeRedirectView = z.infer<typeof authorizeRedirectViewSchema>

/**
 * What the token endpoint answers (RFC 6749 §5.1). Snake case because the RFC
 * names the fields. No `refresh_token`: when the token expires the client
 * runs the flow again (design §5.4).
 */
export const oauthTokenViewSchema = z
  .strictObject({
    /** `qt_<id>.qs_<secret>`, sent as `Authorization: Bearer`. */
    access_token: z.string(),
    token_type: z.literal('Bearer'),
    /** Seconds until it stops working; absent for a token approved without an expiry. */
    expires_in: z.number().int().optional(),
    /** The scopes granted, space-separated, by the names `scopes_supported` lists. */
    scope: z.string(),
  })
  .meta({ description: 'An access token: a personal token with the scopes the person approved.' })

export type OAuthTokenView = z.infer<typeof oauthTokenViewSchema>

/** What the revocation endpoint answers, every time (RFC 7009 §2.2). */
export const oauthRevokeViewSchema = z
  .strictObject({})
  .meta({ description: 'Nothing: the same answer whether or not the token existed.' })

export type OAuthRevokeView = z.infer<typeof oauthRevokeViewSchema>
