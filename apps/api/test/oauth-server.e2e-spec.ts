import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { OAuthClient, type OAuthClientDocument } from '../src/auth/oauth-server/oauth-client.schema'
import { OAuthClientsService } from '../src/auth/oauth-server/oauth-clients.service'
import { withTestApp, type TestApp } from './setup'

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
      'WWW-Authenticate,Mcp-Session-Id,X-Request-Id',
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
