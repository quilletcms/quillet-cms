import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { withTestApp, type TestApp } from './setup'

/** Any origin at all: the delivery API is a public read surface. */
const ORIGIN = 'https://someone-elses-site.example'

/**
 * Cross-origin access to the read API, and nothing else.
 *
 * The browser SDK is served from the customer's own domain, so every delivery
 * request it makes is cross-origin — without these headers the browser discards
 * the answer before the SDK sees it. The management API is the opposite case:
 * the dashboard is same-origin, and a wildcard `Access-Control-Allow-Origin`
 * there would invite any page on the internet to try the session cookie.
 */
describe('cors on the delivery api', () => {
  let harness: TestApp | undefined
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })

  afterAll(async () => {
    await harness?.close()
  })

  /**
   * The preflight is answered by the middleware, before routing — so it needs
   * neither a real project nor a credential, which is exactly what a browser
   * sends: a bare `OPTIONS` with no `Authorization` header.
   */
  it('answers a delivery preflight with what a browser needs', async () => {
    const res = await request(app.getHttpServer())
      .options('/d/v1/some-project/prod/list')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization,if-none-match')
      .expect(204)

    expect(res.headers['access-control-allow-origin']).toBe('*')
    expect(res.headers['access-control-allow-methods']).toBe('GET,HEAD,OPTIONS')
    expect(res.headers['access-control-allow-headers']).toBe(
      'Authorization,If-None-Match,Content-Type',
    )
    expect(res.headers['access-control-max-age']).toBe('600')
  })

  /**
   * No credentials, ever. `Access-Control-Allow-Credentials` alongside a
   * wildcard origin is rejected by browsers anyway, and delivery keys travel in
   * a header the SDK sets rather than in a cookie the browser attaches.
   */
  it('allows no credentials', async () => {
    const res = await request(app.getHttpServer())
      .options('/d/v1/some-project/prod/content/docs/intro')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'GET')
      .expect(204)

    expect(res.headers['access-control-allow-credentials']).toBeUndefined()
  })

  /**
   * The headers a caching SDK reads, and the ones the bytes route's own
   * answers are made of.
   *
   * A cross-origin response exposes only a short safelist by default, so
   * without this the `ETag` a conditional request needs is invisible to the
   * very client that would send it back. `Content-Range`, `Accept-Ranges` and
   * `Content-Disposition` are not on that safelist either — `Range` itself is,
   * for a single range, so no preflight is involved — which meant a
   * cross-origin `fetch` that sent a `Range` got a 206 whose `Content-Range`
   * it could not read.
   *
   * Asserted on a request the guard turns away, because the middleware runs
   * before the guard and the headers must be there either way — and this suite
   * has no business seeding a project to prove a header.
   */
  it('exposes the cache headers on a real delivery request', async () => {
    const res = await request(app.getHttpServer())
      .get('/d/v1/some-project/prod/list')
      .set('Origin', ORIGIN)

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.headers['access-control-allow-origin']).toBe('*')
    expect(res.headers['access-control-expose-headers']).toBe(
      'ETag,Cache-Control,X-Request-Id,Accept-Ranges,Content-Range,Content-Disposition',
    )
  })

  it('sends no cors headers on the management api', async () => {
    const preflight = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')

    expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
    expect(preflight.headers['access-control-allow-methods']).toBeUndefined()

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'nobody@example.test', password: 'wrong password entirely' })

    expect(login.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('sends no cors headers on the probes either', async () => {
    const res = await request(app.getHttpServer()).get('/healthz').set('Origin', ORIGIN).expect(200)
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })
})
