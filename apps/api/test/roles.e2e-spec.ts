import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { servedRoles } from '../src/app/roles'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import { PersonalTokensService } from '../src/auth/personal-tokens/personal-tokens.service'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { ServeGuard } from '../src/app/serve.guard'
import { ConfigService } from '../src/config/config.module'
import { parseConfig } from '../src/config/config.schema'
import { listeningPort, mcpClients } from './helpers/mcp'
import { withTestApp, type TestApp } from './setup'

/**
 * A dashboard build, as far as the API is concerned: an `index.html` and assets.
 *
 * The same shape `dashboard-static.e2e-spec.ts` builds. A build that is present
 * is the case the switch has to beat — with no build there is nothing to turn
 * off, and a suite proving `SERVE_DASHBOARD=off` against a missing build would
 * pass for the wrong reason.
 */
function fakeBuild(): string {
  const dist = mkdtempSync(join(tmpdir(), 'quillet-dist-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Quillet</title>')
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)')
  return dist
}

/** What a request to a surface this instance is not serving is told. */
const API_NOT_SERVED_BODY = { error: 'not_found', message: 'This instance does not serve the API.' }

/** And what `/mcp` and its metadata are told when `SERVE_MCP` is off. */
const MCP_NOT_SERVED_BODY = { error: 'not_found', message: 'This instance does not serve MCP.' }

/**
 * The role switches (§8): one image, three surfaces, and an environment that
 * says which of them a given process answers.
 *
 * Each block boots its own application, because the switches are read once at
 * boot and a suite cannot flip them under a running app. What every block pins
 * alongside its own surface is that the probes keep answering — an instance
 * serving only MCP is still a pod an orchestrator has to be able to watch.
 */
describe('role switches', () => {
  describe('SERVE_API=off', () => {
    let harness: TestApp | undefined
    const http = () => request(harness!.app.getHttpServer())

    beforeAll(async () => {
      harness = await withTestApp({ env: { SERVE_API: 'off', SERVE_MCP: 'on' } })
    })

    afterAll(async () => {
      await harness?.close()
    })

    it('answers the api and delivery with a json 404, and the probes as ever', async () => {
      const res = await http().get('/api/v1/auth/options').expect(404)
      expect(res.body).toEqual(API_NOT_SERVED_BODY)
      const delivery = await http().get('/d/v1/p/prod/list').expect(404)
      expect(delivery.body).toEqual(API_NOT_SERVED_BODY)
      await http().get('/healthz').expect(200)
      await http().get('/readyz').expect(200)
    })

    /**
     * The gate sits in front of the guards, so a write never reaches the
     * session check, the body's validation or the rate limiter: an instance
     * that does not serve the API has nothing to say about why the request
     * would have been refused.
     */
    it('answers every method, and the bare prefixes, the same way', async () => {
      const post = await http().post('/api/v1/auth/login').send({}).expect(404)
      expect(post.body).toEqual(API_NOT_SERVED_BODY)
      expect((await http().get('/api').expect(404)).body).toEqual(API_NOT_SERVED_BODY)
      expect((await http().get('/d').expect(404)).body).toEqual(API_NOT_SERVED_BODY)
    })

    /**
     * What this shape is *for*: the MCP-only half of a split deployment, which
     * answers an assistant's calls with a token the full instance issued.
     * Nothing here can mint one — the API is off — so the person and the token
     * are written straight to the shared database, as the full instance would
     * have written them.
     */
    it('serves an authenticated MCP client', async () => {
      const users = harness!.app.get<Model<UserDocument>>(getModelToken(User.name))
      const user = await users.create({ email: 'mcp-only@example.test', name: 'MCP only' })
      const { token, secret } = await harness!.app
        .get(PersonalTokensService)
        .mint(user._id.toString(), 'split deployment', '30d')

      const clients = mcpClients(() => listeningPort(harness!.app))
      try {
        const client = await clients.connect(bearerOf(token.tokenId, secret))
        const { tools } = await client.listTools()
        expect(tools.map((tool) => tool.name)).toContain('list_projects')
      } finally {
        await clients.closeAll()
      }
    })
  })

  describe('SERVE_API=off with the dashboard served', () => {
    let harness: TestApp | undefined
    let dist: string
    const http = () => request(harness!.app.getHttpServer())

    beforeAll(async () => {
      dist = fakeBuild()
      harness = await withTestApp({ env: { SERVE_API: 'off', DASHBOARD_DIST: dist } })
    })

    afterAll(async () => {
      await harness?.close()
      rmSync(dist, { recursive: true, force: true })
    })

    /**
     * A dashboard-only instance is a static host in front of an API that runs
     * elsewhere. Its own `/api` must still be the JSON 404 that says so, never
     * the SPA shell — a page there would be a 200 of HTML that a client reads
     * as a parse error naming nothing.
     */
    it('serves the pages and answers the api with json, not the shell', async () => {
      await http().get('/').expect(200).expect('content-type', /html/)
      const api = await http()
        .get('/api/v1/nothing-here')
        .expect(404)
        .expect('content-type', /json/)
      expect(api.body).toEqual(API_NOT_SERVED_BODY)
      const delivery = await http().get('/d/v1/acme/prod/content/landing').expect(404)
      expect(delivery.body).toEqual(API_NOT_SERVED_BODY)
    })

    /**
     * `/.well-known` is outside `/api`, so the authorization server's metadata
     * is gated by its own guard — and everything else under it must not be
     * the shell either: an MCP client that falls back to OpenID discovery and
     * gets a 200 of HTML has a parse error where a 404 would have told it to
     * stop looking.
     */
    it('answers the discovery paths with json, not the shell', async () => {
      const metadata = await http()
        .get('/.well-known/oauth-authorization-server')
        .expect(404)
        .expect('content-type', /json/)
      expect(metadata.body).toEqual(API_NOT_SERVED_BODY)
      await http()
        .get('/.well-known/openid-configuration')
        .expect(404)
        .expect('content-type', /json/)
    })
  })

  describe('SERVE_MCP at its default', () => {
    let harness: TestApp | undefined
    let dist: string
    const http = () => request(harness!.app.getHttpServer())

    beforeAll(async () => {
      // With a dashboard, so the refusal has the shell's fallback to beat: an
      // MCP client pointed at an instance that does not serve it must read a
      // JSON 404, never a 200 of HTML it then fails to parse.
      dist = fakeBuild()
      harness = await withTestApp({ env: { DASHBOARD_DIST: dist } })
    })

    afterAll(async () => {
      await harness?.close()
      rmSync(dist, { recursive: true, force: true })
    })

    /**
     * Off unless asked for (§8.1). Through the real routes, so it is the
     * guard on `/mcp` and on its metadata that answers — before the bearer is
     * looked at, so a token is never verified for a surface that is not here.
     */
    it('serves no /mcp by default', async () => {
      const post = await http()
        .post('/mcp')
        .set('Authorization', 'Bearer qt_x.qs_y')
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
        .expect(404)
      expect(post.body).toEqual(MCP_NOT_SERVED_BODY)
      expect(post.headers['www-authenticate']).toBeUndefined()
      const get = await http().get('/mcp').expect(404).expect('content-type', /json/)
      expect(get.body).toEqual(MCP_NOT_SERVED_BODY)
      expect((await http().delete('/mcp').expect(404)).body).toEqual(MCP_NOT_SERVED_BODY)
      const scoped = await http()
        .get('/.well-known/oauth-protected-resource/mcp')
        .expect(404)
        .expect('content-type', /json/)
      expect(scoped.body).toEqual(MCP_NOT_SERVED_BODY)
      const root = await http().get('/.well-known/oauth-protected-resource').expect(404)
      expect(root.body).toEqual(MCP_NOT_SERVED_BODY)
      // The API's own discovery document is not MCP's to withhold.
      await http().get('/.well-known/oauth-authorization-server').expect(200)
    })

    it('answers a miss under /mcp with json, not the shell', async () => {
      await http().get('/mcp/anything').expect(404).expect('content-type', /json/)
    })
  })

  describe('SERVE_DASHBOARD=off with a build present', () => {
    let harness: TestApp | undefined
    let dist: string
    const http = () => request(harness!.app.getHttpServer())

    beforeAll(async () => {
      dist = fakeBuild()
      harness = await withTestApp({ env: { SERVE_DASHBOARD: 'off', DASHBOARD_DIST: dist } })
    })

    afterAll(async () => {
      await harness?.close()
      rmSync(dist, { recursive: true, force: true })
    })

    it('serves no page and keeps the api', async () => {
      await http().get('/').expect(404)
      await http().get('/p/acme/docs/landing').expect(404)
      await http().get('/assets/app-abc123.js').expect(404)
      await http().get('/api/v1/auth/options').expect(200)
    })
  })

  /** A valid configuration, for the cases that set `serve` themselves. */
  const cfg = parseConfig({
    PORT: '3000',
    MONGO_URI: 'mongodb://localhost:27017/quillet',
    REDIS_URL: 'redis://localhost:6379',
    SESSION_SECRET: 'x'.repeat(32),
    BASE_URL: 'http://localhost:3000',
    WEBHOOK_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
  })

  /**
   * The guard on its own, beside the real routes above that carry it: the
   * body it produces is the one `FieldErrorFilter` rewrites into the envelope.
   */
  describe('ServeGuard', () => {
    const guard = (
      role: 'api' | 'mcp',
      serve: { api: boolean; dashboard: boolean; mcp: boolean },
    ) => {
      const Guard = ServeGuard(role) as new (config: ConfigService) => {
        canActivate: () => boolean
      }
      return new Guard(new ConfigService({ ...cfg, serve }))
    }

    it('lets a served role through and answers 404 with its sentence otherwise', () => {
      expect(guard('mcp', { api: false, dashboard: false, mcp: true }).canActivate()).toBe(true)
      expect(() => guard('mcp', { api: true, dashboard: true, mcp: false }).canActivate()).toThrow(
        expect.objectContaining({
          status: 404,
          message: 'This instance does not serve MCP.',
        }) as Error,
      )
      expect(() => guard('api', { api: false, dashboard: false, mcp: true }).canActivate()).toThrow(
        expect.objectContaining({
          status: 404,
          message: 'This instance does not serve the API.',
        }) as Error,
      )
    })

    it('is one class per role', () => {
      expect(ServeGuard('mcp')).toBe(ServeGuard('mcp'))
      expect(ServeGuard('api')).not.toBe(ServeGuard('mcp'))
    })
  })

  describe('the boot line', () => {
    /**
     * The line is written by `main.ts`, which no suite boots, so the function
     * that decides what it says is what is asserted on. The dashboard needs
     * both the switch and a build: a switch left on over a missing build
     * serves nothing, and the line must not claim otherwise.
     */
    it('names the roles this instance serves', () => {
      expect(
        servedRoles({ ...cfg, serve: { api: true, dashboard: true, mcp: false } }, false),
      ).toEqual(['api'])
      expect(
        servedRoles({ ...cfg, serve: { api: true, dashboard: true, mcp: true } }, true),
      ).toEqual(['api', 'dashboard', 'mcp'])
      expect(
        servedRoles({ ...cfg, serve: { api: false, dashboard: false, mcp: true } }, true),
      ).toEqual(['mcp'])
    })
  })
})
