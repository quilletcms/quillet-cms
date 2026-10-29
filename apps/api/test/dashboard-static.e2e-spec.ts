import { SwaggerModule } from '@nestjs/swagger'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { JsonLogger } from '../src/common/logging/logger'
import { buildOpenApiDocument } from '../src/openapi'
import { withTestApp, type TestApp } from './setup'

/** The path `main.ts` mounts Swagger on outside production. */
const DOCS_PATH = 'api/docs'

/** A dashboard build, as far as the API is concerned: an `index.html` and assets. */
function fakeBuild(): string {
  const dist = mkdtempSync(join(tmpdir(), 'quillet-dist-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Quillet</title>')
  // A real file with an extension, at the root: the rule below is about paths
  // that match *nothing*, and a build that ships a robots.txt must still serve
  // it — the static middleware runs before the fallback.
  writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nAllow: /\n')
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)')
  return dist
}

/**
 * The dashboard is served by the API itself, from the same origin (spec §12.1).
 *
 * That is what lets the session cookie work without CORS, and it is also the
 * thing most likely to break something else: a single-page app needs every
 * unknown path to answer with `index.html`, and "every unknown path" is one
 * careless wildcard away from swallowing the API, the delivery surface and the
 * probes an orchestrator watches. Each test below pins one half of that: the
 * dashboard is really served, and nothing the API owns is shadowed by it.
 */
describe('dashboard static serving', () => {
  describe('with a dashboard build', () => {
    let harness: TestApp | undefined
    let dist: string

    const http = () => request(harness!.app.getHttpServer())

    beforeAll(async () => {
      dist = fakeBuild()
      harness = await withTestApp({
        env: { DASHBOARD_DIST: dist },
        // Mounted exactly where `main.ts` mounts it outside production, so this
        // suite exercises the docs path a developer actually gets.
        beforeInit: (app) => SwaggerModule.setup(DOCS_PATH, app, buildOpenApiDocument(app)),
      })
    })

    afterAll(async () => {
      await harness?.close()
      rmSync(dist, { recursive: true, force: true })
    })

    it('serves index.html at / and for deep links, and keeps the api untouched', async () => {
      await http()
        .get('/')
        .expect(200)
        .expect('content-type', /html/)
        .expect('cache-control', /no-cache/)
      await http().get('/p/acme/docs/landing/hero').expect(200).expect('content-type', /html/)
      await http()
        .get('/assets/app-abc123.js')
        .expect(200)
        .expect('cache-control', /immutable/)
      await http().get('/api/v1/auth/me').expect(401)
      await http().get('/healthz').expect(200).expect('content-type', /json/)
    })

    /**
     * The management API's 404s have to stay 404s. A route that does not exist
     * under `/api` is a client bug, and answering it with a page — 200, text
     * or HTML — turns `res.json()` on the other side into a parse error that
     * names nothing.
     */
    it('does not answer an unknown api or delivery path with the dashboard', async () => {
      await http().get('/api/v1/nothing-here').expect(404).expect('content-type', /json/)
      await http().get('/d/v1/acme/prod/content/landing/hero').expect(401)
      // The keyless bytes route answers no differently: it is already under
      // the excluded `/d` prefix, and an `<img>` whose src 404s must get the
      // API's JSON rather than a 200 of `index.html` that a browser would try
      // to decode as a picture.
      await http()
        .get('/d/v1/acme/assets/b7k2m9x4q1w8e5r3t6y2u1i8o4')
        .expect(404)
        .expect('content-type', /json/)
      await http().get('/readyz').expect(200).expect('content-type', /json/)
      // The MCP endpoint is the API's too, and an assistant that typoed its
      // path must not be handed a page to parse as JSON-RPC.
      await http().get('/mcp/nothing-here').expect(404).expect('content-type', /json/)
    })

    /**
     * A single-page app needs every unknown *route* to answer with its shell.
     * It does not need every unknown *file* to: `/robots.txt` answered as HTML
     * with a 200 is a robots file a crawler reads as "allow everything", and
     * `/favicon.ico` answered as HTML is a broken icon the browser will ask for
     * again on every page.
     */
    it('answers an unknown path with a file extension as a 404 that says so', async () => {
      for (const path of [
        '/favicon.ico',
        '/sitemap.xml',
        '/nope/thing.png',
        '/apple-touch-icon.png',
        // Shares its first letters with an app route and must not be taken for
        // one: the boundary after `/p` is what keeps `/pricing.png` a file.
        '/pricing.png',
        '/projects.json',
      ]) {
        const res = await http().get(path).expect(404).expect('content-type', /json/)
        expect(res.body).toEqual({ error: 'not_found', message: 'No such file.' })
      }
    })

    /**
     * Express does not decode `req.path` before it matches, so `%2E` reaches
     * the rule as three characters and the final segment looks extensionless.
     * Nothing is read and nothing traverses — `express.static` still serves
     * only real files, and the fallback only ever sends a fixed `index.html` —
     * but a crawler asking for `/robots%2Etxt` is asking for a file, and
     * answering it with a page is the wrong kind of answer.
     */
    it('reads a percent-encoded dot as the file extension it is', async () => {
      for (const path of ['/nope%2Etxt', '/nope%2Fthing%2Epng']) {
        const res = await http().get(path).expect(404).expect('content-type', /json/)
        expect(res.body).toEqual({ error: 'not_found', message: 'No such file.' })
      }
      // A lone `%` is not decodable, and must not take the rule down with it:
      // no extension, so it is still a route.
      await http().get('/100%25').expect(200).expect('content-type', /html/)
    })

    it('still serves a file with an extension that the build actually ships', async () => {
      await http()
        .get('/robots.txt')
        .expect(200)
        .expect('content-type', /text\/plain/)
      await http()
        .get('/assets/app-abc123.js')
        .expect(200)
        .expect('cache-control', /immutable/)
    })

    it('still answers an extensionless unknown path with index.html', async () => {
      for (const path of ['/', '/nothing-here', '/deep/unknown/path']) {
        await http().get(path).expect(200).expect('content-type', /html/)
      }
    })

    /**
     * The half of the rule that has to come first. A document key may contain a
     * dot, so `landing/hero.md` is a key and `/p/acme/docs/landing/hero.md` is a
     * deep link to it — a reader reloading that page must get the app, not a
     * 404 about a file nobody asked for. Every top-level route the router file
     * tree defines is treated the same way.
     */
    it('always answers an app route with index.html, dotted segment or not', async () => {
      for (const path of [
        '/p/acme/docs/landing/hero.md',
        '/p/acme/docs/landing/hero',
        '/p/acme/settings/keys',
        '/projects/new',
        '/oauth/authorize',
        '/login',
        '/register',
      ]) {
        await http().get(path).expect(200).expect('content-type', /html/)
      }
    })

    /**
     * The approval page an MCP client opens (design §5.3) is a page whose one
     * button hands a credential away, which is the page a clickjacker frames.
     * Nothing frames the dashboard, so the refusal goes on every HTML response
     * it gets — `index.html` itself, and the fallback that answers a deep link
     * such as the authorize URL, query and all.
     */
    it('refuses to be framed, at the root and on a deep link to the approval page', async () => {
      for (const path of [
        '/',
        '/index.html',
        '/oauth/authorize?client_id=qc_1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=xyz',
        '/p/acme/docs/landing/hero.md',
      ]) {
        await http()
          .get(path)
          .expect(200)
          .expect('content-type', /html/)
          .expect('x-frame-options', 'DENY')
          .expect('content-security-policy', "frame-ancestors 'none'")
      }
    })

    /**
     * Only the pages: a hashed script or the robots file is not something a
     * browser frames, and the policy's other directives are not this rule's to
     * decide — `frame-ancestors` is the whole of it.
     */
    it('leaves files that are not pages without the frame headers', async () => {
      for (const path of ['/assets/app-abc123.js', '/robots.txt']) {
        const res = await http().get(path).expect(200)
        expect(res.headers['x-frame-options']).toBeUndefined()
        expect(res.headers['content-security-policy']).toBeUndefined()
      }
    })

    /** And the API's own 404s keep their own message: they are not file requests. */
    it('leaves an unknown api path answering as the api', async () => {
      const res = await http().get('/api/v1/nothing-here.json').expect(404)
      expect(res.body.message).not.toBe('No such file.')
    })

    /** Swagger lives under `/api`, so the same exclusion has to cover it. */
    it('leaves the api docs reachable', async () => {
      const res = await http().get(`/${DOCS_PATH}`).expect(200)
      expect(res.text).toMatch(/swagger/i)
      expect(res.text).not.toMatch(/<title>Quillet<\/title>/)
    })
  })

  describe('without a dashboard build', () => {
    let harness: TestApp | undefined
    let lines: string[]

    beforeAll(async () => {
      lines = []
      harness = await withTestApp({
        env: { DASHBOARD_DIST: '/nonexistent/dist' },
        logger: new JsonLogger({ level: 'info', stream: { write: (line) => lines.push(line) } }),
      })
    })

    afterAll(async () => {
      await harness?.close()
    })

    it('boots and answers 404 at /', async () => {
      await request(harness!.app.getHttpServer()).get('/').expect(404)
    })

    it('still answers the api and the probes', async () => {
      await request(harness!.app.getHttpServer()).get('/healthz').expect(200)
      await request(harness!.app.getHttpServer()).get('/api/v1/auth/me').expect(401)
    })

    /**
     * One line, at `info`, naming the directory it looked in — an API serving
     * no dashboard is a normal deployment (the CLI-only image) and a broken one
     * (a build that did not run) at the same time, and the only way to tell
     * them apart from outside is this line.
     */
    it('says so once, in one json line, with the path it looked at', () => {
      const disabled = lines
        .map((line) => JSON.parse(line) as { level: string; message: string })
        .filter((record) => record.message.includes('dashboard.disabled'))
      expect(disabled).toHaveLength(1)
      expect(disabled[0].level).toBe('info')
      expect(disabled[0].message).toContain('/nonexistent/dist')
    })
  })
})
