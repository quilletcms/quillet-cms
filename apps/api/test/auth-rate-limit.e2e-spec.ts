import request from 'supertest'
import { registerAndLogin } from './helpers/factory'
import { testKeys, withTestApp } from './setup'

/**
 * Each block boots its own application, because the throttler counts per
 * handler per address and every other suite's sign-ins would otherwise eat this
 * one's budget — and because the proxy settings under test are decided at boot.
 * A fresh app starts the count at zero, so the limit is reached in a few hundred
 * milliseconds instead of waiting out a window.
 */
const LIMIT = 10
const PASSWORD = 'correct horse battery staple'
const FORWARDED_FOR = '203.0.113.9'

describe('auth rate limiting', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({ env: { AUTH_RATE_LIMIT: String(LIMIT) } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('turns away login attempts once the per-address limit is spent', async () => {
    // One register and one login, so the login budget has one attempt on it.
    const { user } = await registerAndLogin(ctx.app, { password: PASSWORD })

    const statuses: number[] = []
    for (let i = 0; i < LIMIT; i++) {
      const res = await http()
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: PASSWORD })
      statuses.push(res.status)
    }

    // Attempts 2..LIMIT are still inside the window's allowance; the one after
    // it is the first over the line.
    expect(statuses.slice(0, -1)).toEqual(Array(LIMIT - 1).fill(200))
    expect(statuses.at(-1)).toBe(429)
  })

  it('leaves every other route unthrottled', async () => {
    // Runs after the login limit above is already spent: if the throttler were
    // global, or keyed by address alone, these would answer 429.
    for (let i = 0; i < LIMIT + 5; i++) {
      await http().get('/healthz').expect(200)
      await http().get('/api/v1/auth/me').expect(401)
    }
  })

  it('refuses the request when the counter cannot be read, rather than waving it through', async () => {
    // The key the previous tests have been counting against, whatever address
    // this machine's loopback resolves to.
    const [key] = await testKeys(ctx.redis, 'ratelimit:AuthController.login:*')
    expect(key).toBeDefined()

    // A list where an integer belongs: `INCR` fails with WRONGTYPE, inside a
    // transaction that itself resolves normally.
    await ctx.redis.del(key)
    await ctx.redis.rpush(key, 'not a counter')

    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: PASSWORD })
      .expect(503)
    expect(res.body).toEqual({ error: 'rate_limit_unavailable', message: expect.any(String) })
  })
})

describe('auth rate limiting behind a trusted proxy', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>

  beforeAll(async () => {
    ctx = await withTestApp({ env: { TRUST_PROXY: '1', AUTH_RATE_LIMIT: String(LIMIT) } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('counts against the address the proxy reports, not the proxy itself', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', FORWARDED_FOR)
      .send({ email: 'nobody@example.com', password: PASSWORD })
      .expect(401)

    expect(await testKeys(ctx.redis, 'ratelimit:AuthController.login:*')).toEqual([
      `ratelimit:AuthController.login:${FORWARDED_FOR}`,
    ])
  })
})

describe('auth rate limiting with no proxy configured', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>

  beforeAll(async () => {
    ctx = await withTestApp({ env: { AUTH_RATE_LIMIT: String(LIMIT) } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('ignores a forwarded address it has no reason to believe', async () => {
    // Without `TRUST_PROXY` the header is just something the caller wrote, and
    // honouring it would hand every attacker a fresh budget per request.
    await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', FORWARDED_FOR)
      .send({ email: 'nobody@example.com', password: PASSWORD })
      .expect(401)

    const keys = await testKeys(ctx.redis, 'ratelimit:AuthController.login:*')
    expect(keys).toHaveLength(1)
    expect(keys[0]).not.toContain(FORWARDED_FOR)
    expect(keys[0]).toMatch(/(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/)
  })
})
