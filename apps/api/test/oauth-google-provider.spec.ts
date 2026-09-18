import { GoogleProvider } from '../src/auth/oauth/google.provider'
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

const config = { clientId: 'gid', clientSecret: 'gsecret', allowed: ['example.com'] }

describe('GoogleProvider', () => {
  it('builds the authorize URL with the OpenID scopes, an account chooser, and the domain hint', () => {
    const url = new URL(
      new GoogleProvider(config, fakeFetch({}).impl).authorizeUrl('st8', 'http://cb'),
    )
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'gid',
      redirect_uri: 'http://cb',
      response_type: 'code',
      scope: 'openid email profile',
      state: 'st8',
      prompt: 'select_account',
      hd: 'example.com',
    })
  })

  it('sends no domain hint when more than one domain is allowed', () => {
    const two = { ...config, allowed: ['example.com', 'example.org'] }
    const url = new URL(new GoogleProvider(two, fakeFetch({}).impl).authorizeUrl('s', 'http://cb'))
    expect(url.searchParams.has('hd')).toBe(false)
  })

  it('exchanges the code as a form and returns the token', async () => {
    const { impl, calls } = fakeFetch({
      'https://oauth2.googleapis.com/token': () => json({ access_token: 'tok', id_token: 'x' }),
    })
    expect(await new GoogleProvider(config, impl).exchangeCode('c0de', 'http://cb')).toBe('tok')
    expect(new Headers(calls[0].init?.headers).get('content-type')).toBe(
      'application/x-www-form-urlencoded',
    )
    expect(Object.fromEntries(new URLSearchParams(String(calls[0].init?.body)))).toEqual({
      code: 'c0de',
      client_id: 'gid',
      client_secret: 'gsecret',
      redirect_uri: 'http://cb',
      grant_type: 'authorization_code',
    })
  })

  it('treats a non-2xx or a missing token as a ProviderError', async () => {
    for (const answer of [json({ error: 'invalid_grant' }, 400), json({})]) {
      const { impl } = fakeFetch({ 'https://oauth2.googleapis.com/token': () => answer })
      await expect(
        new GoogleProvider(config, impl).exchangeCode('x', 'http://cb'),
      ).rejects.toBeInstanceOf(ProviderError)
    }
  })

  it('admits a verified Workspace account whose hosted domain is allowed', async () => {
    const { impl, calls } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({
          sub: '1234',
          email: 'ada@Example.com',
          email_verified: true,
          hd: 'Example.com',
          name: 'Ada',
        }),
    })
    expect(await new GoogleProvider(config, impl).identity('tok')).toEqual({
      id: '1234',
      display: 'example.com',
      name: 'Ada',
      email: 'ada@Example.com',
      member: true,
    })
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe('Bearer tok')
  })

  it('refuses a personal account: no hosted domain means no membership, whatever the address', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({ sub: '9', email: 'someone@example.com', email_verified: true, name: 'S' }),
    })
    const identity = await new GoogleProvider(config, impl).identity('tok')
    expect(identity.member).toBe(false)
    expect(identity.display).toBe('example.com')
  })

  it('drops an unverified email', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () =>
        json({ sub: '9', email: 'x@example.com', email_verified: false, hd: 'example.com' }),
    })
    const identity = await new GoogleProvider(config, impl).identity('tok')
    expect(identity.email).toBeNull()
    expect(identity.member).toBe(true)
    expect(identity.name).toBeNull()
  })

  it('turns a failed userinfo call into a ProviderError', async () => {
    const { impl } = fakeFetch({
      'https://openidconnect.googleapis.com/v1/userinfo': () => json({}, 401),
    })
    await expect(new GoogleProvider(config, impl).identity('tok')).rejects.toBeInstanceOf(
      ProviderError,
    )
  })
})
