/**
 * One shape for every way in that is not a password.
 *
 * A provider knows three things: where to send the browser, how to turn the
 * code that comes back into a token, and who that token belongs to — with the
 * allow-list already applied, because how membership is proved is the one part
 * that differs most between providers (GitHub asks the API per organisation;
 * Google reads a claim). Everything else — the state cookie, the matching rule,
 * the session — is `OAuthSignInService`'s and is written once.
 */
export type ProviderName = 'github' | 'google'

export type Identity = {
  /** The provider's permanent id for this account, as a string. */
  id: string
  /** A handle safe to log: the GitHub login; the Google address's domain. */
  display: string
  name: string | null
  /** Only an address the provider vouches for as verified; otherwise `null`. */
  email: string | null
  /** Whether the allow-list admits this account. */
  member: boolean
}

/** The provider did not answer, or answered something the flow cannot use. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export interface OAuthProvider {
  readonly name: ProviderName
  authorizeUrl(state: string, redirectUri: string): string
  exchangeCode(code: string, redirectUri: string): Promise<string>
  identity(token: string): Promise<Identity>
}

/** Injection tokens; each resolves to `null` while its switch is `off`. */
export const GITHUB_PROVIDER = Symbol('GITHUB_PROVIDER')
export const GOOGLE_PROVIDER = Symbol('GOOGLE_PROVIDER')

/** A provider that does not answer in this long is treated as down. */
export const PROVIDER_TIMEOUT_MS = 10_000

/** GitHub refuses requests with no user agent; Google does not mind one. */
export const USER_AGENT = 'Quillet'
