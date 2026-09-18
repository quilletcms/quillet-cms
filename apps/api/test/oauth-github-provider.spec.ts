import { GitHubProvider } from '../src/auth/oauth/github.provider'
import { ProviderError } from '../src/auth/oauth/provider'

type Call = { url: string; init: RequestInit | undefined }

/** A `fetch` that answers from a table and remembers what it was asked. */
function fakeFetch(routes: Record<string, () => Response>) {
  const calls: Call[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    const route = routes[url]
    if (!route) throw new Error(`unexpected fetch ${url}`)
    return route()
  }) as typeof fetch
  return { impl, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const config = { clientId: 'cid', clientSecret: 'csecret', allowed: ['acme', 'globex'] }

describe('GitHubProvider', () => {
  it('builds the authorize URL with the three scopes and the state', () => {
    const url = new URL(
      new GitHubProvider(config, fakeFetch({}).impl).authorizeUrl('st8', 'http://cb'),
    )
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'http://cb',
      scope: 'read:user user:email read:org',
      state: 'st8',
    })
  })

  it('exchanges the code as JSON and returns the token', async () => {
    const { impl, calls } = fakeFetch({
      'https://github.com/login/oauth/access_token': () => json({ access_token: 'tok' }),
    })
    expect(await new GitHubProvider(config, impl).exchangeCode('c0de', 'http://cb')).toBe('tok')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      client_id: 'cid',
      client_secret: 'csecret',
      code: 'c0de',
      redirect_uri: 'http://cb',
    })
    expect(new Headers(calls[0].init?.headers).get('accept')).toBe('application/json')
  })

  it('treats an error body, a missing token and a non-2xx as a ProviderError', async () => {
    for (const answer of [json({ error: 'bad_verification_code' }), json({}), json({}, 500)]) {
      const { impl } = fakeFetch({ 'https://github.com/login/oauth/access_token': () => answer })
      await expect(
        new GitHubProvider(config, impl).exchangeCode('x', 'http://cb'),
      ).rejects.toBeInstanceOf(ProviderError)
    }
  })

  it('reads the user, the primary verified email, and stops at the first org that admits them', async () => {
    const { impl, calls } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 42, login: 'octocat', name: 'Octo Cat' }),
      'https://api.github.com/user/emails': () =>
        json([
          { email: 'old@example.test', primary: false, verified: true },
          { email: 'octo@example.test', primary: true, verified: true },
        ]),
      'https://api.github.com/user/memberships/orgs/acme': () =>
        json({ message: 'Not Found' }, 404),
      'https://api.github.com/user/memberships/orgs/globex': () => json({ state: 'active' }),
    })
    const identity = await new GitHubProvider(config, impl).identity('tok')
    expect(identity).toEqual({
      id: '42',
      display: 'octocat',
      name: 'Octo Cat',
      email: 'octo@example.test',
      member: true,
    })
    for (const call of calls) {
      const headers = new Headers(call.init?.headers)
      expect(headers.get('authorization')).toBe('Bearer tok')
      expect(headers.get('x-github-api-version')).toBe('2022-11-28')
      expect(headers.get('user-agent')).toBe('Quillet')
    }
  })

  it('reports no email when the primary one is unverified, and no membership when every org says no', async () => {
    const { impl } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 7, login: 'nobody', name: null }),
      'https://api.github.com/user/emails': () =>
        json([{ email: 'x@example.test', primary: true, verified: false }]),
      'https://api.github.com/user/memberships/orgs/acme': () => json({}, 403),
      'https://api.github.com/user/memberships/orgs/globex': () => json({ state: 'pending' }),
    })
    const identity = await new GitHubProvider(config, impl).identity('tok')
    expect(identity.email).toBeNull()
    expect(identity.member).toBe(false)
    expect(identity.name).toBeNull()
  })

  it('turns any other membership status into a ProviderError rather than a refusal', async () => {
    const { impl } = fakeFetch({
      'https://api.github.com/user': () => json({ id: 7, login: 'nobody', name: null }),
      'https://api.github.com/user/emails': () => json([]),
      'https://api.github.com/user/memberships/orgs/acme': () => json({}, 502),
    })
    await expect(new GitHubProvider(config, impl).identity('tok')).rejects.toBeInstanceOf(
      ProviderError,
    )
  })
})
