import type { Scope } from '../../keys/scopes'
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
  /** The app it was minted for — a connected AI assistant — or `null` for a terminal's. */
  app: string | null
  /** What it may do, or `null` for everything its owner may do. */
  scopes: Scope[] | null
  /** The OAuth client it was issued to, or `null` for a token minted by hand. */
  clientId: string | null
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
    app: token.app,
    // Copied out of the Mongoose array into a plain one, so nothing downstream
    // holds a live document path. Stored as plain strings, but only `mint`,
    // which takes `Scope[]`, ever writes the column.
    scopes: token.scopes ? ([...token.scopes] as Scope[]) : null,
    clientId: token.clientId,
    expiresAt: token.expiresAt,
    lastUsedAt: token.lastUsedAt,
    createdAt: token.createdAt,
    revokedAt: token.revokedAt,
  }
}
