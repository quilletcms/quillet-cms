import { z } from 'zod'
import { isoDateTime, nullableIsoDateTime } from '../openapi/wire'
import { KEY_KINDS, SCOPES } from './scopes'

/**
 * `KeyView`, as it arrives on the wire.
 *
 * `secretHash` is absent here for the same reason it is absent from the view:
 * it is the one field that must never leave the server, and a schema that
 * described it would be an invitation to start sending it. Strict, so a
 * response that grew one would fail `views.e2e-spec` rather than be stripped.
 */
export const keyViewSchema = z
  .strictObject({
    id: z.string(),
    /** The public half of the credential, and the basic-auth user name. */
    keyId: z.string(),
    name: z.string(),
    kind: z.enum(KEY_KINDS),
    scopes: z.array(z.enum(SCOPES)),
    /** The environment's key, not its id, and `null` for a key bound to none. */
    env: z.string().nullable(),
    /**
     * Whether the environment this key was bound to has since been deleted —
     * the one thing that tells that key apart from one bound to no
     * environment at all, both of which answer `env: null`.
     */
    envDeleted: z.boolean(),
    expiresAt: nullableIsoDateTime,
    lastUsedAt: nullableIsoDateTime,
    createdAt: isoDateTime,
    revokedAt: nullableIsoDateTime,
    /**
     * The access group a delivery key belongs to, by name, or `null` for none:
     * such a key reads public content only.
     */
    group: z.string().nullable(),
    /** When the key last moved between groups; `null` if it never has. */
    groupChangedAt: nullableIsoDateTime,
  })
  .meta({ description: 'An API key, without its secret.' })

/** `MintedKeyView`: the creation response, and the only sight of the secret. */
export const mintedKeyViewSchema = keyViewSchema
  .extend({
    /**
     * Shown once, here. It is never stored in a form anything can read back, so
     * a client that does not keep it has to mint another key.
     */
    secret: z.string(),
  })
  .meta({
    description:
      'A freshly minted API key. The `secret` appears in this response and nowhere ' +
      'else, ever — store it now or mint another key.',
  })
