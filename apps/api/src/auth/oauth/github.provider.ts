import type { OAuthProviderConfig } from '../../config/config.schema'
import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  USER_AGENT,
  type Identity,
  type OAuthProvider,
} from './provider'

const AUTHORIZE = 'https://github.com/login/oauth/authorize'
const TOKEN = 'https://github.com/login/oauth/access_token'
const API = 'https://api.github.com'
/** `read:org` is what lets a member's own token reveal a private membership. */
const SCOPE = 'read:user user:email read:org'

type GitHubUser = { id: number; login: string; name: string | null }
type GitHubEmail = { email: string; primary: boolean; verified: boolean }

export class GitHubProvider implements OAuthProvider {
  readonly name = 'github' as const

  constructor(
    private readonly config: OAuthProviderConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(AUTHORIZE)
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('scope', SCOPE)
    url.searchParams.set('state', state)
    return url.toString()
  }

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const res = await this.fetchImpl(TOKEN, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
    if (!res.ok) throw new ProviderError(`github token exchange answered ${res.status}`, res.status)
    const body = (await res.json()) as { access_token?: string; error?: string }
    if (body.error || !body.access_token) {
      throw new ProviderError(`github token exchange refused: ${body.error ?? 'no token'}`)
    }
    return body.access_token
  }

  async identity(token: string): Promise<Identity> {
    const user = await this.api<GitHubUser>(token, '/user')
    const emails = await this.api<GitHubEmail[]>(token, '/user/emails')
    // Only an address GitHub has verified: an unverified one is the one way a
    // stranger could claim somebody else's account by email.
    const primary = emails.find((entry) => entry.primary && entry.verified)
    return {
      id: String(user.id),
      display: user.login,
      name: user.name,
      email: primary?.email ?? null,
      member: await this.isMember(token),
    }
  }

  /**
   * One request per allowed organisation, in configured order, stopping at the
   * first that admits the person. No pagination, and a private membership
   * counts, because the token is the member's own and carries `read:org`.
   */
  private async isMember(token: string): Promise<boolean> {
    for (const org of this.config.allowed) {
      const res = await this.get(token, `/user/memberships/orgs/${encodeURIComponent(org)}`)
      if (res.status === 404 || res.status === 403) continue
      if (!res.ok) throw new ProviderError(`github membership answered ${res.status}`, res.status)
      const body = (await res.json()) as { state?: string }
      if (body.state === 'active') return true
    }
    return false
  }

  private async api<T>(token: string, path: string): Promise<T> {
    const res = await this.get(token, path)
    if (!res.ok) throw new ProviderError(`github ${path} answered ${res.status}`, res.status)
    return (await res.json()) as T
  }

  private get(token: string, path: string): Promise<Response> {
    return this.fetchImpl(`${API}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    })
  }
}
