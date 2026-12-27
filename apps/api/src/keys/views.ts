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
  /**
   * Whether the environment this key was bound to has since been deleted.
   *
   * `env: null` answers two different keys — one that was never bound to an
   * environment, and one whose environment is gone — and a client that cannot
   * tell them apart has to guess. The guess reads as "every environment",
   * which is a reach the second key never had, on the one screen that answers
   * "what could this credential reach?". The binding itself survives on the
   * row: deleting an environment revokes its keys, it does not unbind them.
   */
  envDeleted: boolean
  expiresAt: Date | null
  lastUsedAt: Date | null
  createdAt: Date
  revokedAt: Date | null
  /**
   * The access group a delivery key belongs to, by name, or `null` for none —
   * a key that reads public content only. Also `null` for a revoked key whose
   * group has since been deleted.
   */
  group: string | null
  /** When the key last moved between groups after minting; `null` if it never has. */
  groupChangedAt: Date | null
}

/** The creation response: the view, plus the one and only sight of the secret. */
export type MintedKeyView = KeyView & { secret: string }

/**
 * `envKeys` maps environment id to environment key. The caller passes it in
 * because the keys module knows nothing about environments — a key stores an
 * id, and only the project's own environment list can name it.
 *
 * A map built from the *live* environments, which is what makes the missing
 * entry meaningful: a key holding an id no entry names is a key whose
 * environment has been deleted, and that is the whole of `envDeleted`.
 *
 * `groupNames` maps access group id to name, from the project row, for the
 * same reason: a key stores the id, and only the project can name it.
 */
export function toKeyView(
  key: ApiKeyDocument,
  envKeys: Map<string, string>,
  groupNames: Map<string, string>,
): KeyView {
  const env = key.envId ? (envKeys.get(key.envId.toString()) ?? null) : null
  // `??` because a row written before access groups existed has neither field.
  const groupId = key.groupId ?? null
  return {
    id: key._id.toString(),
    keyId: key.keyId,
    name: key.name,
    kind: key.kind,
    scopes: key.scopes,
    env,
    envDeleted: key.envId !== null && env === null,
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    createdAt: key.createdAt,
    revokedAt: key.revokedAt,
    group: groupId ? (groupNames.get(groupId.toString()) ?? null) : null,
    groupChangedAt: key.groupChangedAt ?? null,
  }
}
