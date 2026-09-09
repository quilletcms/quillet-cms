import request from 'supertest'
import { AUTH_RATE_LIMIT } from '../src/auth/rate-limit'
import { registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

/**
 * Its own application, because the throttler counts per handler per address and
 * every other suite's sign-ins would otherwise eat this one's budget. A fresh
 * app starts the count at zero, so the limit can be reached in a few hundred
 * milliseconds instead of waiting out a window.
 */
describe('auth rate limiting', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  const password = 'correct horse battery staple'

  beforeAll(async () => {
    ctx = await withTestApp()
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('turns away login attempts once the per-address limit is spent', async () => {
    // One register and one login, so the login budget has one attempt on it.
    const { user } = await registerAndLogin(ctx.app, { password })

    const statuses: number[] = []
    for (let i = 0; i < AUTH_RATE_LIMIT; i++) {
      const res = await http().post('/api/v1/auth/login').send({ email: user.email, password })
      statuses.push(res.status)
    }

    // Attempts 2..AUTH_RATE_LIMIT are still inside the window's allowance; the
    // one after it is the first over the line.
    expect(statuses.slice(0, -1)).toEqual(Array(AUTH_RATE_LIMIT - 1).fill(200))
    expect(statuses.at(-1)).toBe(429)
  })

  it('leaves every other route unthrottled', async () => {
    // Runs after the login limit above is already spent: if the throttler were
    // global, or keyed by address alone, these would answer 429.
    for (let i = 0; i < AUTH_RATE_LIMIT + 5; i++) {
      await http().get('/healthz').expect(200)
      await http().get('/api/v1/auth/me').expect(401)
    }
  })
})
