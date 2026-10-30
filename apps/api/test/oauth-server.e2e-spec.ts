import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { createHash, randomBytes } from 'node:crypto'
import request from 'supertest'
import { OAuthClient, type OAuthClientDocument } from '../src/auth/oauth-server/oauth-client.schema'
import { OAuthClientsService } from '../src/auth/oauth-server/oauth-clients.service'
import { registerAndLogin } from './helpers/factory'
import { testKeys, withTestApp, type TestApp } from './setup'

/** Any origin at all: a browser-hosted MCP client lives on somebody else's site. */
const ORIGIN = 'https://inspector.example'

const REGISTER = '/api/v1/oauth/register'
const METADATA = '/.well-known/oauth-authorization-server'

/**
 * Quillet as an OAuth authorization server, the part a client meets first
 * (design §5.1, §5.2): the metadata document that says where everything is,
 * and dynamic client registration, which is how an assistant that has never
 * seen this installation gets a `client_id` to start the flow with.
 */
describe('oauth clients and discovery', () => {
  let harness: TestApp | undefined
  const http = () => request(harness!.app.getHttpServer())

  beforeAll(async () => {
    harness = await withTestApp()
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('publishes the authorization server metadata', async () => {
    const res = await http().get(METADATA).expect(200)
    expect(res.body).toEqual({
      issuer: 'http://localhost:3000',
      authorization_endpoint: 'http://localhost:3000/oauth/authorize',
      token_endpoint: 'http://localhost:3000/api/v1/oauth/token',
      registration_endpoint: 'http://localhost:3000/api/v1/oauth/register',
      revocation_endpoint: 'http://localhost:3000/api/v1/oauth/revoke',
      revocation_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      grant_types_supported: ['authorization_code'],
      response_types_supported: ['code'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['read', 'write', 'publish'],
    })
  })

  it('registers a public client and names its redirect uris back', async () => {
    const res = await http()
      .post(REGISTER)
      .send({
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3334/cb'],
      })
      .expect(201)

    expect(res.body).toEqual({
      client_id: expect.stringMatching(/^qc_[A-Za-z0-9_-]{22}$/),
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3334/cb'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    })
    expect(res.body).not.toHaveProperty('client_secret')

    // Stored as the row the authorize step will look up, with the use clock
    // started at registration so an unused client expires 90 days after it.
    const clients = harness!.app.get<Model<OAuthClientDocument>>(getModelToken(OAuthClient.name))
    const row = await clients.findOne({ clientId: res.body.client_id }).lean().exec()
    expect(row).toMatchObject({
      name: 'Claude',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3334/cb'],
    })
    expect(row!.lastUsedAt.getTime()).toBe(row!.createdAt.getTime())
    expect(await clients.collection.indexes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { clientId: 1 }, unique: true }),
        expect.objectContaining({ key: { lastUsedAt: 1 }, expireAfterSeconds: 90 * 86400 }),
      ]),
    )

    const found = await harness!.app.get(OAuthClientsService).byId(res.body.client_id)
    expect(found?.name).toBe('Claude')
    expect(await harness!.app.get(OAuthClientsService).byId('qc_nobody')).toBeNull()
  })

  /**
   * RFC 7591 lets a client ask for things; the server answers with what it
   * registered. A client asking for a secret or a refresh grant gets a public
   * client with the one grant this server has, and is told so in the answer.
   */
  it('ignores the metadata it does not support and says what it registered', async () => {
    const res = await http()
      .post(REGISTER)
      .send({
        client_name: 'Inspector',
        redirect_uris: ['http://127.0.0.1:6274/oauth/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'client_secret_post',
        scope: 'read write',
        client_uri: 'https://inspector.example',
      })
      .expect(201)

    expect(res.body.token_endpoint_auth_method).toBe('none')
    expect(res.body.grant_types).toEqual(['authorization_code'])
    expect(res.body).not.toHaveProperty('client_secret')
    expect(res.body).not.toHaveProperty('client_uri')
  })

  /** Cursor's registration, as it sends it: its own scheme, its site, and a loopback port. */
  it('registers cursor with its own undotted scheme', async () => {
    const redirect_uris = [
      'cursor://anysphere.cursor-mcp/oauth/callback',
      'https://www.cursor.com/agents/mcp/oauth/callback',
      'http://localhost:8787/callback',
    ]
    const res = await http()
      .post(REGISTER)
      .send({ client_name: 'Cursor', redirect_uris })
      .expect(201)
    expect(res.body).toMatchObject({ client_name: 'Cursor', redirect_uris })
  })

  it('refuses a plain-http redirect uri under redirect_uris', async () => {
    const res = await http()
      .post(REGISTER)
      .send({ client_name: 'Claude', redirect_uris: ['http://example.com/cb'] })
      .expect(422)
    expect(res.body.error).toBe('validation_failed')
    expect(res.body.fields).toEqual({ redirect_uris: expect.any(String) })
  })

  /**
   * A string the parser would read as another address is refused rather than
   * stored, so the URI an authorization request is matched against and the
   * address the browser is sent to are the same one.
   */
  it('refuses a redirect uri that is not written the way the browser will read it', async () => {
    for (const uri of [
      'https://evil.com\\@claude.ai/cb',
      'https:claude.ai',
      'http://2130706433/cb',
    ]) {
      const res = await http()
        .post(REGISTER)
        .send({ client_name: 'Claude', redirect_uris: [uri] })
        .expect(422)
      expect(res.body.fields).toEqual({ redirect_uris: expect.any(String) })
    }
  })

  it('refuses a registration with no redirect uri at all', async () => {
    for (const body of [
      { client_name: 'Claude' },
      { client_name: 'Claude', redirect_uris: [] },
      { client_name: 'Claude', redirect_uris: 'https://claude.ai/cb' },
    ]) {
      const res = await http().post(REGISTER).send(body).expect(422)
      expect(Object.keys(res.body.fields)).toEqual(['redirect_uris'])
    }
  })

  it('strips control characters and caps the name', async () => {
    const res = await http()
      .post(REGISTER)
      .send({ client_name: 'Cl\u0007aude\u202E', redirect_uris: ['https://claude.ai/cb'] })
      .expect(201)
    expect(res.body.client_name).toBe('Claude')

    const long = await http()
      .post(REGISTER)
      .send({ client_name: 'x'.repeat(65), redirect_uris: ['https://claude.ai/cb'] })
      .expect(422)
    expect(long.body.fields).toEqual({ client_name: expect.any(String) })

    await http()
      .post(REGISTER)
      .send({ client_name: 'x'.repeat(64), redirect_uris: ['https://claude.ai/cb'] })
      .expect(201)

    // A name that is there but is not text is still refused.
    const wrongType = await http()
      .post(REGISTER)
      .send({ client_name: 42, redirect_uris: ['https://claude.ai/cb'] })
      .expect(422)
    expect(Object.keys(wrongType.body.fields)).toEqual(['client_name'])
  })

  /**
   * Characters that draw nothing — zero-width spaces and joiners, the word
   * joiner, the Hangul fillers — would let `Cla\u200Bude` pass for a name it is
   * not, or let a name that is all filler show as an empty space on the
   * approval page. Gone like the controls, and a name with nothing visible
   * left is no name at all.
   */
  it('strips invisible format characters and fillers from the name', async () => {
    const cases: [string, string][] = [
      ['Cla\u200Bude\u2060\uFEFF', 'Claude'],
      ['\u00ADClaude\u200D', 'Claude'],
      ['\u3164', 'claude.ai'],
      ['\u115F\u1160\uFFA0\u200B ', 'claude.ai'],
    ]
    for (const [client_name, expected] of cases) {
      const res = await http()
        .post(REGISTER)
        .send({ client_name, redirect_uris: ['https://claude.ai/cb'] })
        .expect(201)
      expect(res.body.client_name).toBe(expected)
    }
  })

  /**
   * RFC 7591 makes `client_name` optional, and a client that conforms must be
   * able to connect. Without one, the client is called by where its codes go:
   * the host of its first redirect URI, or the scheme of an app's own URI.
   */
  it('names a client that sends no name after its first redirect uri', async () => {
    const cases: [unknown, string, string][] = [
      [undefined, 'https://claude.ai/api/mcp/auth_callback', 'claude.ai'],
      [null, 'http://127.0.0.1:6274/oauth/callback', '127.0.0.1'],
      ['', 'http://localhost:3334/cb', 'localhost'],
      ['\u0000\u0007 ', 'http://[::1]:8080/cb', '[::1]'],
      [undefined, 'com.example.app:/oauth', 'com.example.app'],
      // An app's scheme is the app, whatever looks like a host after it.
      [undefined, 'com.evil.app://claude.ai/cb', 'com.evil.app'],
      [undefined, `https://${'a'.repeat(60)}.example/cb`, `${'a'.repeat(60)}.exa`],
    ]
    for (const [client_name, uri, expected] of cases) {
      const body: Record<string, unknown> = { redirect_uris: [uri, 'https://second.example/cb'] }
      if (client_name !== undefined) body.client_name = client_name
      const res = await http().post(REGISTER).send(body).expect(201)
      expect(res.body.client_name).toBe(expected)
    }
  })

  it('answers a cross-origin preflight on register and the metadata', async () => {
    for (const path of [REGISTER, METADATA, '/api/v1/oauth/token', '/mcp']) {
      const res = await http()
        .options(path)
        .set('Origin', ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type,mcp-protocol-version')
        .expect(204)
      expect(res.headers['access-control-allow-origin']).toBe('*')
      expect(res.headers['access-control-allow-methods']).toBe('GET,POST,DELETE,OPTIONS')
      expect(res.headers['access-control-allow-headers']).toBe(
        'Authorization,Content-Type,Mcp-Protocol-Version,Mcp-Session-Id,Accept',
      )
      expect(res.headers['access-control-max-age']).toBe('600')
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
    }

    const metadata = await http().get(METADATA).set('Origin', ORIGIN).expect(200)
    expect(metadata.headers['access-control-allow-origin']).toBe('*')
    expect(metadata.headers['access-control-expose-headers']).toBe(
      'WWW-Authenticate,Mcp-Session-Id,X-Request-Id,Retry-After',
    )
  })

  /**
   * The approval routes are session routes: the cookie is the credential, and
   * an allowed origin there would let any page approve on the person's behalf.
   */
  it('keeps the rest of the oauth api same-origin', async () => {
    const res = await http()
      .options('/api/v1/oauth/authorize')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })
})

describe('oauth client registration rate limit', () => {
  let harness: TestApp | undefined
  const http = () => request(harness!.app.getHttpServer())

  beforeAll(async () => {
    harness = await withTestApp({ env: { AUTH_RATE_LIMIT: '2' } })
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('spends the auth budget per address', async () => {
    const body = { client_name: 'Claude', redirect_uris: ['https://claude.ai/cb'] }
    await http().post(REGISTER).send(body).expect(201)
    await http().post(REGISTER).send(body).expect(201)
    await http().post(REGISTER).send(body).expect(429)
    // Its own budget: registering clients does not lock anybody out of signing in.
    await http().post('/api/v1/auth/login').send({ email: 'a@b.test', password: 'x' }).expect(401)
  })
})

describe('oauth discovery when the api is not served', () => {
  let harness: TestApp | undefined
  const http = () => request(harness!.app.getHttpServer())

  beforeAll(async () => {
    harness = await withTestApp({ env: { SERVE_API: 'off', SERVE_MCP: 'on' } })
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('hides the metadata when the api is not served', async () => {
    const res = await http().get(METADATA).expect(404)
    expect(res.body).toEqual({
      error: 'not_found',
      message: 'This instance does not serve the API.',
    })
    await http()
      .post(REGISTER)
      .send({ client_name: 'Claude', redirect_uris: ['https://claude.ai/cb'] })
      .expect(404)
  })
})

const AUTHORIZE = '/api/v1/oauth/authorize'
const TOKEN = '/api/v1/oauth/token'
const REVOKE = '/api/v1/oauth/revoke'

/** A fresh PKCE pair, as a client makes one per sign-in: `S256` over 32 random bytes. */
function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

/**
 * The authorization-code flow an MCP client runs (design §5.3, §5.4): the
 * approval page asks the API to describe a request, the person approves it
 * into a one-time code, and the client trades the code and its PKCE verifier
 * for a personal token carrying the scopes the person left ticked.
 */
describe('oauth authorization code flow', () => {
  let harness: TestApp | undefined
  const http = () => request(harness!.app.getHttpServer())

  let cookie: string[]
  let client_id: string
  let verifier: string
  let params: Record<string, string>

  async function registerClient(name: string, uris: string[]): Promise<string> {
    const res = await http()
      .post(REGISTER)
      .send({ client_name: name, redirect_uris: uris })
      .expect(201)
    return res.body.client_id as string
  }

  function describeRequest(query: Record<string, string>, as: string[] | null = cookie) {
    const req = http().get(AUTHORIZE).query(query)
    return as ? req.set('Cookie', as) : req
  }

  function approve(as: string[], body: Record<string, unknown>) {
    return http().post(AUTHORIZE).set('Cookie', as).send(body)
  }

  /** Approves `params` with `scopes` and answers the code the redirect carries. */
  async function codeFor(scopes: string[] = ['read'], extra: Record<string, unknown> = {}) {
    const res = await approve(cookie, { ...params, scopes, expiresIn: '90d', ...extra }).expect(200)
    return new URL(res.body.redirectTo as string).searchParams.get('code')!
  }

  function exchange(fields: Record<string, string>) {
    return http()
      .post(TOKEN)
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code_verifier: verifier,
        redirect_uri: 'https://claude.ai/cb',
        client_id,
        ...fields,
      })
  }

  beforeAll(async () => {
    harness = await withTestApp({ env: { MCP_RESOURCE_URLS: 'https://mcp.example.com/mcp' } })
    cookie = (await registerAndLogin(harness.app)).cookie
    client_id = await registerClient('Claude', ['https://claude.ai/cb', 'http://127.0.0.1:6274/cb'])
  })

  beforeEach(() => {
    const pair = pkce()
    verifier = pair.verifier
    params = {
      client_id,
      redirect_uri: 'https://claude.ai/cb',
      response_type: 'code',
      state: 'xyz',
      code_challenge: pair.challenge,
      code_challenge_method: 'S256',
    }
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('describes a valid request to the approval page', async () => {
    const res = await describeRequest({ ...params, scope: 'read write' }).expect(200)
    expect(res.body).toEqual({
      client: { name: 'Claude', redirectHost: 'claude.ai' },
      scopes: ['read', 'write'],
      lifetimes: ['30d', '90d', '365d'],
    })
  })

  /**
   * Clients ask for scopes this server has never heard of — `openid`,
   * `offline_access` — out of habit. Refusing them would refuse the client;
   * they are dropped, and nothing left means the least the page offers.
   */
  it('defaults the scopes to read and ignores names it does not know', async () => {
    const cases: [string | undefined, string[]][] = [
      [undefined, ['read']],
      ['', ['read']],
      ['openid offline_access', ['read']],
      ['publish read', ['publish', 'read']],
      ['write  write openid read', ['write', 'read']],
    ]
    for (const [scope, expected] of cases) {
      const query = scope === undefined ? params : { ...params, scope }
      const res = await describeRequest(query).expect(200)
      expect(res.body.scopes).toEqual(expected)
    }
  })

  /** A connected app may not call `/api/v1/oauth/*` as a credential (§10). */
  it('needs a session', async () => {
    await describeRequest(params, null).expect(401)
    await http()
      .post(AUTHORIZE)
      .send({ ...params, scopes: ['read'], expiresIn: '90d' })
      .expect(401)

    const minted = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send({ name: 'app', app: 'App', scopes: ['content:read'] })
      .expect(201)
    const bearer = `Bearer ${minted.body.tokenId}.${minted.body.secret}`
    await http().get(AUTHORIZE).query(params).set('Authorization', bearer).expect(401)
    await http()
      .post(AUTHORIZE)
      .set('Authorization', bearer)
      .send({ ...params, scopes: ['read'], expiresIn: '90d' })
      .expect(401)
  })

  /**
   * The redirect URI is the thing that failed, so a refusal is shown on the
   * page and never sent there (§5.3) — not even as an `error=` redirect.
   */
  it('refuses an unknown client, a foreign redirect uri and plain pkce without redirecting', async () => {
    const cases: [Record<string, string>, string][] = [
      [{ client_id: 'qc_nobody' }, 'client_id'],
      [{ redirect_uri: 'https://evil.example/cb' }, 'redirect_uri'],
      [{ code_challenge_method: 'plain' }, 'code_challenge_method'],
      [{ code_challenge_method: '' }, 'code_challenge_method'],
      [{ code_challenge: 'short' }, 'code_challenge'],
      [{ response_type: 'token' }, 'response_type'],
    ]
    for (const [override, field] of cases) {
      for (const res of [
        await describeRequest({ ...params, ...override }),
        await approve(cookie, { ...params, ...override, scopes: ['read'], expiresIn: '90d' }),
      ]) {
        expect(res.status).toBe(422)
        expect(res.body.error).toBe('validation_failed')
        expect(Object.keys(res.body.fields)).toEqual([field])
        expect(res.headers.location).toBeUndefined()
      }
    }

    // A request with no PKCE at all is refused for both halves of it.
    const bare: Record<string, string> = { ...params }
    delete bare.code_challenge
    delete bare.code_challenge_method
    const res = await describeRequest(bare).expect(422)
    expect(Object.keys(res.body.fields).sort()).toEqual(['code_challenge', 'code_challenge_method'])
  })

  /** Matched exactly (§5.2): another spelling is another URI. */
  it('treats a case or trailing-slash difference in redirect_uri as foreign', async () => {
    for (const redirect_uri of [
      'https://Claude.ai/cb',
      'https://claude.ai/cb/',
      'https://claude.ai/CB',
      'http://127.0.0.1:6275/cb',
    ]) {
      const res = await describeRequest({ ...params, redirect_uri }).expect(422)
      expect(Object.keys(res.body.fields)).toEqual(['redirect_uri'])
      expect(res.headers.location).toBeUndefined()
    }
    // The second registered URI is as good as the first.
    await describeRequest({ ...params, redirect_uri: 'http://127.0.0.1:6274/cb' }).expect(200)
  })

  it('accepts its own resource and a listed one, refuses a stranger', async () => {
    for (const resource of ['http://localhost:3000/mcp', 'https://mcp.example.com/mcp']) {
      await describeRequest({ ...params, resource }).expect(200)
    }
    for (const resource of ['https://evil.example/mcp', 'http://localhost:3000/mcp/']) {
      const res = await describeRequest({ ...params, resource }).expect(422)
      expect(res.body.fields).toEqual({ resource: expect.any(String) })
      const approved = await approve(cookie, {
        ...params,
        resource,
        scopes: ['read'],
        expiresIn: '90d',
      }).expect(422)
      expect(Object.keys(approved.body.fields)).toEqual(['resource'])
    }
  })

  it('approves into a one-time code and exchanges it for a scoped token', async () => {
    const { redirectTo } = (
      await approve(cookie, {
        ...params,
        resource: 'http://localhost:3000/mcp',
        scopes: ['read', 'write'],
        expiresIn: '90d',
      }).expect(200)
    ).body
    const url = new URL(redirectTo as string)
    expect(url.origin + url.pathname).toBe('https://claude.ai/cb')
    expect(url.searchParams.get('state')).toBe('xyz')
    expect(url.searchParams.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const res = await exchange({ code: url.searchParams.get('code')! }).expect(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toMatchObject({ token_type: 'Bearer', scope: 'read write' })
    expect(res.body.access_token).toMatch(/^qt_[A-Za-z0-9_-]+\.qs_/)
    expect(res.body.expires_in).toBeGreaterThan(89 * 86400)
    expect(res.body.expires_in).toBeLessThanOrEqual(90 * 86400)
    expect(res.body).not.toHaveProperty('refresh_token')

    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${res.body.access_token}`)
      .expect(200)
    const listed = (await http().get('/api/v1/auth/tokens').set('Cookie', cookie)).body.find(
      (t: { tokenId: string }) => t.tokenId === res.body.access_token.split('.')[0],
    )
    expect(listed).toMatchObject({
      app: 'Claude',
      name: 'Claude',
      scopes: ['content:read', 'content:write'],
      clientId: client_id,
    })
  })

  /** `state` is the client's, passed back untouched, and absent when it sent none. */
  it('passes state through untouched and keeps the redirect uri as registered', async () => {
    const odd = 'a b&c=d/é?'
    const withState = await approve(cookie, {
      ...params,
      state: odd,
      scopes: ['read'],
      expiresIn: '30d',
    }).expect(200)
    expect(new URL(withState.body.redirectTo).searchParams.get('state')).toBe(odd)

    const stateless: Record<string, string> = { ...params }
    delete stateless.state
    const without = await approve(cookie, {
      ...stateless,
      scopes: ['read'],
      expiresIn: '30d',
    }).expect(200)
    expect(new URL(without.body.redirectTo).searchParams.has('state')).toBe(false)
    expect(without.body.redirectTo).toMatch(/^https:\/\/claude\.ai\/cb\?code=[A-Za-z0-9_-]{43}$/)
  })

  it('refuses a replayed code, a wrong verifier, a wrong client and a wrong redirect uri with invalid_grant', async () => {
    const code = await codeFor()
    await exchange({ code }).expect(200)
    const replayed = await exchange({ code }).expect(400)
    expect(replayed.body).toEqual({
      error: 'invalid_grant',
      error_description: expect.any(String),
      message: replayed.body.error_description,
    })

    const other = await registerClient('Other', ['https://claude.ai/cb'])
    const wrongs: Record<string, string>[] = [
      { code_verifier: pkce().verifier },
      { client_id: other },
      { redirect_uri: 'http://127.0.0.1:6274/cb' },
      { code: 'not-a-code' },
    ]
    for (const wrong of wrongs) {
      const res = await exchange({ code: await codeFor(), ...wrong }).expect(400)
      expect(res.body.error).toBe('invalid_grant')
    }

    // Presented wrongly once, a code is spent: the right verifier afterwards
    // does not bring it back.
    const spent = await codeFor()
    await exchange({ code: spent, code_verifier: pkce().verifier }).expect(400)
    expect((await exchange({ code: spent }).expect(400)).body.error).toBe('invalid_grant')
  })

  it('refuses an unknown grant type and a json body', async () => {
    const code = await codeFor()
    const refresh = await exchange({ code, grant_type: 'refresh_token' }).expect(400)
    expect(refresh.body.error).toBe('unsupported_grant_type')

    const json = await http()
      .post(TOKEN)
      .send({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: 'https://claude.ai/cb',
        client_id,
      })
      .expect(400)
    expect(json.body.error).toBe('invalid_request')

    for (const missing of ['grant_type', 'code', 'code_verifier', 'redirect_uri', 'client_id']) {
      const fields: Record<string, string> = {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: 'https://claude.ai/cb',
        client_id,
      }
      delete fields[missing]
      const res = await http().post(TOKEN).type('form').send(fields).expect(400)
      expect(res.body.error).toBe('invalid_request')
    }

    // Refused before the store is touched, so the code is still good.
    await exchange({ code }).expect(200)
  })

  /** A client whose registration has expired cannot redeem a code issued before it went. */
  it('refuses a code whose client is gone with invalid_client', async () => {
    const doomed = await registerClient('Doomed', ['https://claude.ai/cb'])
    const res = await approve(cookie, {
      ...params,
      client_id: doomed,
      scopes: ['read'],
      expiresIn: '90d',
    }).expect(200)
    const code = new URL(res.body.redirectTo).searchParams.get('code')!
    const clients = harness!.app.get<Model<OAuthClientDocument>>(getModelToken(OAuthClient.name))
    await clients.deleteOne({ clientId: doomed }).exec()
    const refused = await exchange({ code, client_id: doomed }).expect(400)
    expect(refused.body.error).toBe('invalid_client')
  })

  /**
   * A client's registration lives as long as it is in use (§5.2), and "in use"
   * is the token working, not only the approval that issued it: otherwise a
   * client dies with its first 90-day token and the sign-in that follows the
   * expiry is refused as an unknown client.
   */
  describe('keeping a client alive', () => {
    const clients = () =>
      harness!.app.get<Model<OAuthClientDocument>>(getModelToken(OAuthClient.name))
    const aged = () => new Date(Date.now() - 30 * 86_400_000)

    /** The row's `lastUsedAt` once it has moved past `since`, or `null` if it never does. */
    async function advancedPast(clientId: string, since: Date): Promise<Date | null> {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const row = await clients().findOne({ clientId }).exec()
        if (row && row.lastUsedAt.getTime() > since.getTime()) return row.lastUsedAt
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      return null
    }

    /** Ages the row, and this process's note of it, as `touch` reads both. */
    async function age(clientId: string, at: Date) {
      await clients()
        .updateOne({ clientId }, { $set: { lastUsedAt: at } })
        .exec()
      const service = harness!.app.get(OAuthClientsService) as unknown as {
        noted: Map<string, number>
      }
      service.noted.set(clientId, at.getTime())
    }

    it('moves the expiry on when a token issued to it is used', async () => {
      const kept = await registerClient('Kept', ['https://claude.ai/cb'])
      const code = await codeFor(['read'], { client_id: kept })
      const issued = await exchange({ code, client_id: kept }).expect(200)
      const since = aged()
      await age(kept, since)

      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${issued.body.access_token}`)
        .expect(200)

      expect(await advancedPast(kept, since)).not.toBeNull()
    })

    it('moves the expiry on at the token exchange', async () => {
      const kept = await registerClient('Exchanged', ['https://claude.ai/cb'])
      const code = await codeFor(['read'], { client_id: kept })
      const since = aged()
      await age(kept, since)

      await exchange({ code, client_id: kept }).expect(200)

      expect(await advancedPast(kept, since)).not.toBeNull()
    })
  })

  /** Hashed at rest and gone in two minutes (§10). */
  it('lets a code die after 120 seconds', async () => {
    const code = await codeFor()
    const key = `oauthcode:${createHash('sha256').update(code).digest('hex')}`
    const ttl = await harness!.redis.ttl(key)
    expect(ttl).toBeGreaterThanOrEqual(110)
    expect(ttl).toBeLessThanOrEqual(120)

    // Nothing in the store holds the code itself.
    for (const stored of await testKeys(harness!.redis, 'oauthcode:*')) {
      expect(stored).not.toContain(code)
      expect(await harness!.redis.get(stored)).not.toContain(code)
    }
  })

  it('revokes a token on request and says nothing about one it does not know', async () => {
    const issued = await exchange({ code: await codeFor() }).expect(200)
    const bearer = `Bearer ${issued.body.access_token}`
    await http().get('/api/v1/auth/me').set('Authorization', bearer).expect(200)

    const revoked = await http()
      .post(REVOKE)
      .type('form')
      .send({ token: issued.body.access_token, token_type_hint: 'access_token' })
      .expect(200)
    expect(revoked.body).toEqual({})
    await http().get('/api/v1/auth/me').set('Authorization', bearer).expect(401)

    // Again, and for things that never were tokens: the same answer.
    for (const token of [
      issued.body.access_token,
      'garbage',
      'qt_nobody.qs_nothing',
      `${issued.body.access_token.split('.')[0]}.qs_wrong`,
    ]) {
      const res = await http().post(REVOKE).type('form').send({ token }).expect(200)
      expect(res.body).toEqual({})
    }
  })

  it('refuses a revocation request that names no token', async () => {
    const res = await http().post(REVOKE).type('form').send({}).expect(400)
    expect(res.body.error).toBe('invalid_request')
  })

  it('mints nothing when no scope is left ticked', async () => {
    const before = (await testKeys(harness!.redis, 'oauthcode:*')).length
    for (const body of [
      { ...params, scopes: [], expiresIn: '90d' },
      { ...params, scopes: ['admin'], expiresIn: '90d' },
      { ...params, scopes: ['read'], expiresIn: '7d' },
      // An assistant's token always expires: the approval page offers no
      // "never", and the API does not take one it was not offered.
      { ...params, scopes: ['read'], expiresIn: null },
    ]) {
      const res = await approve(cookie, body).expect(422)
      expect(res.headers.location).toBeUndefined()
      expect(res.body.fields).toEqual(
        body.expiresIn === '7d' || body.expiresIn === null
          ? { expiresIn: expect.any(String) }
          : { scopes: expect.any(String) },
      )
    }
    expect(await testKeys(harness!.redis, 'oauthcode:*')).toHaveLength(before)
  })
})

describe('oauth token endpoint rate limit', () => {
  let harness: TestApp | undefined
  const http = () => request(harness!.app.getHttpServer())

  beforeAll(async () => {
    harness = await withTestApp({ env: { AUTH_RATE_LIMIT: '2' } })
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('spends the auth budget per address on token and revoke', async () => {
    // A token request with nothing in it is a 400, a revocation of a token
    // nobody has is a 200; either way the third in the window is a 429.
    for (const [path, status] of [
      [TOKEN, 400],
      [REVOKE, 200],
    ] as const) {
      await http().post(path).type('form').send({ token: 'x' }).expect(status)
      await http().post(path).type('form').send({ token: 'x' }).expect(status)
      await http().post(path).type('form').send({ token: 'x' }).expect(429)
    }
  })
})
