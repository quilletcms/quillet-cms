import type { Scope } from '../keys/scopes'

/**
 * What `GET /auth/me` answers: whoever is asking, whichever credential they
 * hold.
 *
 * A discriminated union rather than one shape with optional halves, because a
 * person and a key have almost nothing in common — a key has no email and a
 * person has no scopes — and a client that had to guess which fields were
 * present would be reading `kind` anyway. This way it reads `kind` once and the
 * compiler does the rest.
 */
export type MeView = PersonMeView | KeyMeView

/** A person: a browser session, or a personal access token they minted. */
export type PersonMeView = {
  kind: 'user'
  id: string
  email: string
  name: string
  /** Which credential this request arrived with. */
  via: 'session' | 'token'
  /**
   * Whether the account has a password at all. An account a GitHub or Google
   * sign-in created has none until one is set from the Account page, which
   * reads this to offer setting one rather than changing it.
   */
  hasPassword: boolean
}

/**
 * A `cli` API key. A delivery key never gets this far: it is confined to
 * `/d/v1`, and the management API refuses it wherever it appears.
 */
export type KeyMeView = {
  kind: 'key'
  /** The public half of the credential — never the secret, which is only hashed. */
  keyId: string
  name: string
  /** The project's slug, as it appears in every URL this key can use. */
  project: string
  /** The environment's key, or `null` for a key that is not bound to one. */
  env: string | null
  scopes: Scope[]
}
