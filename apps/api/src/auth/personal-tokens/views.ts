import type { PersonalTokenDocument } from './schemas/personal-token.schema'

/**
 * Everything a client may see of a personal access token, and nothing else.
 *
 * `secretHash` is absent by construction rather than by deletion: this type is
 * built field by field, so no future column can reach a response by accident,
 * and the one field that must never leave the server is not among them.
 */
export type PersonalTokenView = {
  id: string
  /** The public half of the credential, and the basic-auth user name. */
  tokenId: string
  name: string
  expiresAt: Date | null
  lastUsedAt: Date | null
  createdAt: Date
  revokedAt: Date | null
}

/** The mint response: the view, plus the one and only sight of the secret. */
export type MintedPersonalTokenView = PersonalTokenView & { secret: string }

export function toPersonalTokenView(token: PersonalTokenDocument): PersonalTokenView {
  return {
    id: token._id.toString(),
    tokenId: token.tokenId,
    name: token.name,
    expiresAt: token.expiresAt,
    lastUsedAt: token.lastUsedAt,
    createdAt: token.createdAt,
    revokedAt: token.revokedAt,
  }
}
