import { z } from 'zod'
import { isoDateTime, nullableIsoDateTime } from '../../openapi/wire'
import { SCOPES } from '../../keys/scopes'

/**
 * `PersonalTokenView`, as it arrives on the wire.
 *
 * `secretHash` is absent here for the same reason it is absent from the view:
 * it is the one field that must never leave the server, and a schema that
 * described it would be an invitation to start sending it. Strict, so a
 * response that grew a field would fail `views.e2e-spec` rather than be
 * stripped.
 */
export const personalTokenViewSchema = z
  .strictObject({
    id: z.string(),
    /** The public half of the credential, and the basic-auth user name. */
    tokenId: z.string(),
    name: z.string(),
    /**
     * The application the token was minted for, when it was minted for one: an
     * AI assistant that reaches the API through MCP, named by the OAuth client
     * that was approved or by whoever minted the token by hand. Free text.
     * `null` for a token minted under Tokens, for a terminal.
     */
    app: z.string().nullable(),
    /**
     * What the token may do. `null` is a token that may do everything its
     * owner may — every token minted under Tokens, and every token minted
     * before scopes existed.
     */
    scopes: z.array(z.enum(SCOPES)).nullable(),
    /**
     * The OAuth client the token was issued to when a sign-in approval issued
     * it; `null` for a token minted by hand.
     */
    clientId: z.string().nullable(),
    expiresAt: nullableIsoDateTime,
    lastUsedAt: nullableIsoDateTime,
    createdAt: isoDateTime,
    revokedAt: nullableIsoDateTime,
  })
  .meta({ description: 'A personal access token, without its secret.' })

/** `MintedPersonalTokenView`: the only response that ever carries the secret. */
export const mintedPersonalTokenViewSchema = personalTokenViewSchema
  .extend({
    /**
     * Shown once, here. It is never stored in a form anything can read back, so
     * a client that does not keep it has to mint another token.
     */
    secret: z.string(),
  })
  .meta({
    description:
      'A freshly minted personal access token. The `secret` appears in this response ' +
      'and nowhere else, ever — store it now or mint another token.',
  })
