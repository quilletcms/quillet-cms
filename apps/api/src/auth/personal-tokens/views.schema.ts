import { z } from 'zod'
import { isoDateTime, nullableIsoDateTime } from '../../openapi/wire'
import { TOKEN_APPS } from './personal-tokens.service'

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
     * The application the token was minted for, when the Connected apps page
     * minted it: an AI assistant that reaches the API through an MCP server.
     * `null` for a token minted under Tokens, for a terminal.
     */
    app: z.enum(TOKEN_APPS).nullable(),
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
