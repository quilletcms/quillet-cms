import type { OAuthProviderConfig } from '../../config/config.schema'
import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  USER_AGENT,
  type Identity,
  type OAuthProvider,
} from './provider'

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
/**
 * The userinfo endpoint rather than the `id_token`: it answers the same claims
 * over TLS from Google directly, so there is no signature to verify and no key
 * set to fetch, and the provider stays the same shape as GitHub's.
 */
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo'
const SCOPE = 'openid email profile'

type UserInfo = {
  sub: string
  email?: string
  email_verified?: boolean
  /** The Workspace domain. Set only for Workspace accounts, and only by Google. */
  hd?: string
  name?: string
}

export class GoogleProvider implements OAuthProvider {
  readonly name = 'google' as const

  constructor(
    private readonly config: OAuthProviderConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(AUTHORIZE)
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', SCOPE)
    url.searchParams.set('state', state)
    // A person with several Google accounts picks the Workspace one rather
    // than arriving as whichever was used last.
    url.searchParams.set('prompt', 'select_account')
    // A hint that narrows the account chooser; nothing below relies on it.
    if (this.config.allowed.length === 1) url.searchParams.set('hd', this.config.allowed[0])
    return url.toString()
  }

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const res = await this.fetchImpl(TOKEN, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': USER_AGENT,
      },
      body: new URLSearchParams({
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`google token exchange answered ${res.status}`, res.status)
    const body = (await res.json()) as { access_token?: string }
    if (!body.access_token) throw new ProviderError('google token exchange returned no token')
    return body.access_token
  }

  async identity(token: string): Promise<Identity> {
    const res = await this.fetchImpl(USERINFO, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        'user-agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`google userinfo answered ${res.status}`, res.status)
    const info = (await res.json()) as UserInfo
    const domain = info.email?.split('@')[1]?.toLowerCase() ?? 'google'
    return {
      id: info.sub,
      display: domain,
      name: info.name ?? null,
      email: info.email_verified === true && info.email ? info.email : null,
      // `hd`, never the address's domain: a personal account can carry any
      // address, and only a Workspace account carries a hosted domain.
      member: info.hd !== undefined && this.config.allowed.includes(info.hd.toLowerCase()),
    }
  }
}
