import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import {
  PersonalToken,
  type PersonalTokenDocument,
} from '../src/auth/personal-tokens/schemas/personal-token.schema'
import { apiVersion } from '../src/openapi/workspace'
import { registerAndLogin } from './helpers/factory'
import { listeningPort, mcpClients } from './helpers/mcp'
import { withTestApp, type TestApp } from './setup'

type MintedToken = { id: string; tokenId: string; secret: string }

/** What `/mcp` sends a client looking for where to sign in (§5.1). */
const CHALLENGE =
  'Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"'

/** The same challenge, for a client that did present a token and was refused. */
const INVALID_TOKEN_CHALLENGE = `${CHALLENGE}, error="invalid_token"`

/** The protected-resource metadata both paths answer (§5.1). */
const RESOURCE_METADATA = {
  resource: 'http://localhost:3000/mcp',
  authorization_servers: ['http://localhost:3000'],
  scopes_supported: ['read', 'write', 'publish'],
  bearer_methods_supported: ['header'],
}

/** What the transport requires a POST to accept, as every conforming client sends. */
const ACCEPT = 'application/json, text/event-stream'

/** The first message any client sends. */
const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0' },
  },
}

/** A request a stateless server answers on its own, without an `initialize` before it. */
const LIST_TOOLS = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }

/**
 * The MCP endpoint (design §6): stateless Streamable HTTP at `/mcp`, a
 * personal token as the bearer, and HTTP-level refusals a client acts on.
 *
 * Driven two ways. The SDK's own client is the realistic caller — it is what
 * Claude Desktop, Claude Code and the Inspector are built on, so a test that
 * passes through it passes for them. Raw requests pin what the client hides:
 * the exact challenge header, the status codes, the absence of a cookie.
 */
describe('the MCP endpoint', () => {
  let ctx: TestApp
  let port: number
  let cookie: string[]
  const http = () => request(ctx.app.getHttpServer())
  const tokens = () => ctx.app.get<Model<PersonalTokenDocument>>(getModelToken(PersonalToken.name))

  /** Every client a test connects, closed after it whatever happened. */
  const clients = mcpClients(() => port)
  const client = clients.connect

  async function mint(name: string, expiresIn?: string): Promise<MintedToken> {
    const res = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send(expiresIn ? { name, expiresIn } : { name })
      .expect(201)
    return res.body as MintedToken
  }

  const bearerFor = (token: MintedToken) => bearerOf(token.tokenId, token.secret)

  /** One JSON-RPC message posted as a client would, with `bearer` if given. */
  function post(body: object, bearer?: string) {
    const req = http().post('/mcp').set('Accept', ACCEPT).set('Content-Type', 'application/json')
    return (bearer ? req.set('Authorization', `Bearer ${bearer}`) : req).send(body)
  }

  beforeAll(async () => {
    ctx = await withTestApp({ env: { SERVE_MCP: 'on' } })
    port = listeningPort(ctx.app)
    cookie = (await registerAndLogin(ctx.app)).cookie
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await clients.closeAll()
  })
  afterAll(async () => {
    await ctx?.close()
  })

  describe('authentication', () => {
    it('challenges a request without a token', async () => {
      const res = await http()
        .post('/mcp')
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
        .expect(401)
      expect(res.headers['www-authenticate']).toBe(CHALLENGE)
      // An HTTP refusal, not a JSON-RPC error: the status is what makes a
      // client re-run the sign-in.
      expect(res.body).not.toHaveProperty('jsonrpc')
    })

    it('marks a bad token invalid in the challenge', async () => {
      const res = await post(INITIALIZE, 'qt_x.qs_y').expect(401)
      expect(res.headers['www-authenticate']).toBe(INVALID_TOKEN_CHALLENGE)
      expect(res.headers['www-authenticate']).toMatch(/, error="invalid_token"$/)
    })

    /**
     * §6.2: missing *or malformed* is the plain challenge; only a token that
     * was presented and refused is `invalid_token`. A string that is not a
     * Quillet token is not one this server can call invalid.
     */
    it('answers a bearer that is not a token with the plain challenge', async () => {
      const res = await post(INITIALIZE, 'not-a-quillet-token').expect(401)
      expect(res.headers['www-authenticate']).toBe(CHALLENGE)
    })

    /**
     * The token is the only credential `/mcp` reads (§10). Basic is how the
     * REST API takes a token, not how an MCP client sends one, and a session
     * cookie is what a browser attaches by itself — the one thing a
     * cross-origin page could ride on.
     */
    it('reads neither a Basic header nor a session cookie', async () => {
      const token = await mint('basic')
      const basic = Buffer.from(`${token.tokenId}:${token.secret}`).toString('base64')
      const viaBasic = await http()
        .post('/mcp')
        .set('Accept', ACCEPT)
        .set('Authorization', `Basic ${basic}`)
        .send(INITIALIZE)
        .expect(401)
      expect(viaBasic.headers['www-authenticate']).toBe(CHALLENGE)

      const viaCookie = await http()
        .post('/mcp')
        .set('Accept', ACCEPT)
        .set('Cookie', cookie)
        .send(INITIALIZE)
        .expect(401)
      expect(viaCookie.headers['www-authenticate']).toBe(CHALLENGE)
    })

    it('authenticates as the bearer alone when a session cookie comes with it', async () => {
      // A good session beside a bad bearer: the session must not rescue it.
      const res = await post(INITIALIZE, 'qt_x.qs_y').set('Cookie', cookie).expect(401)
      expect(res.headers['www-authenticate']).toBe(INVALID_TOKEN_CHALLENGE)

      const token = await mint('beside a cookie')
      await post(LIST_TOOLS, bearerFor(token)).set('Cookie', cookie).expect(200)
    })

    it('never sets a cookie', async () => {
      const token = await mint('no cookies')
      const answers = [
        await post(INITIALIZE).expect(401),
        await post(INITIALIZE, 'qt_x.qs_y').set('Cookie', cookie).expect(401),
        await post(INITIALIZE, bearerFor(token)).set('Cookie', cookie).expect(200),
        await post(LIST_TOOLS, bearerFor(token)).expect(200),
        await http().get('/mcp').set('Cookie', cookie).expect(405),
        await http().get('/.well-known/oauth-protected-resource/mcp').expect(200),
      ]
      for (const res of answers) expect(res.headers['set-cookie']).toBeUndefined()
    })
  })

  describe('discovery', () => {
    it('publishes the protected resource metadata at both paths', async () => {
      const scoped = await http().get('/.well-known/oauth-protected-resource/mcp').expect(200)
      expect(scoped.body).toEqual(RESOURCE_METADATA)
      const root = await http().get('/.well-known/oauth-protected-resource').expect(200)
      expect(root.body).toEqual(RESOURCE_METADATA)
    })
  })

  describe('the protocol', () => {
    it('initializes over the sdk client and names itself', async () => {
      const token = await mint('sdk client')
      const c = await client(bearerFor(token))
      expect(c.getServerVersion()).toMatchObject({ name: 'quillet', version: apiVersion() })
      // Tools and nothing else (§6.4), and no promise of change notifications
      // a stateless server has no stream to send on.
      expect(c.getServerCapabilities()).toEqual({ tools: { listChanged: false } })
      expect(c.getInstructions()).toMatch(/list_projects/)
      // Environment names vary — `prod` for new projects, `main` for older
      // ones, whatever the creator chose — so the instructions send a model to
      // `list_environments` rather than promising it a name it might guess.
      expect(c.getInstructions()).toMatch(/list_environments/)
      expect(c.getInstructions()).not.toMatch(/every project has/i)
      // Saving is not publishing — with the one exception said, since a save
      // to a deleted, once-published document is live for readers at once.
      expect(c.getInstructions()).toMatch(/deleted document that had been published/)
      // The two tools the instructions send a model to first exist, so the
      // advice it is given on connecting can be followed.
      const names = (await c.listTools()).tools.map((tool) => tool.name)
      expect(names).toEqual(expect.arrayContaining(['list_projects', 'list_environments']))
    })

    it('issues no session id', async () => {
      const token = await mint('stateless')
      const res = await post(INITIALIZE, bearerFor(token)).expect(200)
      expect(res.headers['mcp-session-id']).toBeUndefined()
      expect(res.body).toMatchObject({
        jsonrpc: '2.0',
        id: 1,
        result: { serverInfo: { name: 'quillet' } },
      })
    })

    it('opens no streams', async () => {
      const token = await mint('no streams')
      const body = {
        error: 'method_not_allowed',
        message: 'This server opens no streams; POST a JSON-RPC message.',
      }
      const get = await http()
        .get('/mcp')
        .set('Accept', 'text/event-stream')
        .set('Authorization', `Bearer ${bearerFor(token)}`)
        .expect(405)
      expect(get.body).toEqual(body)
      expect(get.headers.allow).toBe('POST')
      const del = await http()
        .delete('/mcp')
        .set('Authorization', `Bearer ${bearerFor(token)}`)
        .expect(405)
      expect(del.body).toEqual(body)
    })

    /**
     * The handler runs outside Nest's own response handling (`@Res()`), so a
     * failure inside the transport is the one thing that could leave a
     * request open with nobody to answer it.
     */
    it('answers rather than hangs when the transport throws', async () => {
      const token = await mint('transport throws')
      jest
        .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
        .mockRejectedValue(new Error('boom'))
      const res = await post(LIST_TOOLS, bearerFor(token)).timeout(5_000).expect(500)
      expect(res.body).toEqual({ error: 'internal', message: expect.any(String) as string })
    })
  })

  describe('revocation and expiry', () => {
    it('signs an app out at its next request once revoked', async () => {
      const token = await mint('revoked mid-session')
      const c = await client(bearerFor(token))
      await c.listTools()

      await http().delete(`/api/v1/auth/tokens/${token.id}`).set('Cookie', cookie).expect(204)

      await expect(c.listTools()).rejects.toMatchObject({ code: 401 })
      const raw = await post(LIST_TOOLS, bearerFor(token)).expect(401)
      expect(raw.headers['www-authenticate']).toBe(INVALID_TOKEN_CHALLENGE)
    })

    /**
     * Review focus 4: a token that runs out between two calls is refused at
     * the HTTP level on the second one — the 401 and its challenge, which
     * sends the client back to sign in — and never reaches a tool to come
     * back as a tool error the assistant would just read out.
     */
    it('challenges a token that expired between two calls', async () => {
      const token = await mint('expires between calls', '30d')
      const c = await client(bearerFor(token))
      await c.listTools()

      await tokens()
        .updateOne({ tokenId: token.tokenId }, { $set: { expiresAt: new Date(Date.now() - 1000) } })
        .exec()

      const raw = await post(LIST_TOOLS, bearerFor(token)).expect(401)
      expect(raw.headers['www-authenticate']).toBe(INVALID_TOKEN_CHALLENGE)
      expect(raw.body).not.toHaveProperty('jsonrpc')
      // The client sees the status, which is what sends it back to sign in.
      await expect(c.listTools()).rejects.toMatchObject({ code: 401 })
    })
  })

  describe('cors', () => {
    it('answers a cross-origin preflight', async () => {
      const res = await http()
        .options('/mcp')
        .set('Origin', 'https://inspector.example')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,mcp-protocol-version')
        .expect(204)
      expect(res.headers['access-control-allow-origin']).toBe('*')
      const allowed = res.headers['access-control-allow-headers'].toLowerCase()
      expect(allowed).toContain('authorization')
      expect(allowed).toContain('mcp-protocol-version')

      // What a cross-origin client may read off the answer itself: the
      // challenge that sends it to sign in, and how long a 429 asks it to wait.
      const refused = await post(LIST_TOOLS).set('Origin', 'https://inspector.example').expect(401)
      const exposed = refused.headers['access-control-expose-headers'].toLowerCase().split(',')
      expect(exposed).toEqual(expect.arrayContaining(['www-authenticate', 'retry-after']))
    })
  })
})

/**
 * Its own app, because the budget is read from the environment at boot and
 * the main suite runs with the default 300.
 */
describe('the MCP rate limit', () => {
  let ctx: TestApp
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({ env: { SERVE_MCP: 'on', MCP_RATE_LIMIT: '3' } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('answers 429 with Retry-After at the budget', async () => {
    const { cookie } = await registerAndLogin(ctx.app)
    const minted = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send({ name: 'budget' })
      .expect(201)
    const bearer = bearerOf(minted.body.tokenId as string, minted.body.secret as string)
    const call = () =>
      http()
        .post('/mcp')
        .set('Accept', ACCEPT)
        .set('Authorization', `Bearer ${bearer}`)
        .send(LIST_TOOLS)

    for (let i = 0; i < 3; i++) await call().expect(200)
    const refused = await call().expect(429)
    expect(refused.headers['retry-after']).toBe('60')
    expect(refused.body).not.toHaveProperty('jsonrpc')

    // Per token: another token of the same person has a budget of its own.
    const other = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send({ name: 'another budget' })
      .expect(201)
    await http()
      .post('/mcp')
      .set('Accept', ACCEPT)
      .set(
        'Authorization',
        `Bearer ${bearerOf(other.body.tokenId as string, other.body.secret as string)}`,
      )
      .send(LIST_TOOLS)
      .expect(200)
  })
})
