import { z } from 'zod'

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
