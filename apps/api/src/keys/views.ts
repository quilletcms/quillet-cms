import type { ApiKeyDocument } from './schemas/api-key.schema'
import type { KeyKind, Scope } from './scopes'

/**
 * Everything a client may see of an API key, and nothing else.
 *
 * `secretHash` is absent by construction rather than by deletion: this type is
 * built field by field, so no future column can reach a response by accident,
 * and the one field that must never leave the server is not among them.
 */
export type KeyView = {
  id: string
  keyId: string
  name: string
  kind: KeyKind
  scopes: Scope[]
  /** The environment's key, not its id, and `null` for a key bound to none. */
  env: string | null
  expiresAt: Date | null
  lastUsedAt: Date | null
  createdAt: Date
  revokedAt: Date | null
}

/** The creation response: the view, plus the one and only sight of the secret. */
export type MintedKeyView = KeyView & { secret: string }

/**
 * `envKeys` maps environment id to environment key. The caller passes it in
 * because the keys module knows nothing about environments — a key stores an
 * id, and only the project's own environment list can name it.
 */
export function toKeyView(key: ApiKeyDocument, envKeys: Map<string, string>): KeyView {
  return {
    id: key._id.toString(),
    keyId: key.keyId,
    name: key.name,
    kind: key.kind,
    scopes: key.scopes,
    env: key.envId ? (envKeys.get(key.envId.toString()) ?? null) : null,
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    createdAt: key.createdAt,
    revokedAt: key.revokedAt,
  }
}
