import request from 'supertest'
import { JsonLogger } from '../src/common/logging/logger'
import { registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

/** The session cookie's own lifetime: the store's 7-day idle expiry. */
const IDLE_TTL_SECONDS = 60 * 60 * 24 * 7

describe('auth', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  // Captured rather than printed, so a test can assert on what was *not*
  // logged: a bad request must never leave an error line behind.
  let lines: string[] = []
  const records = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>)

  beforeAll(async () => {
    ctx = await withTestApp({
      logger: new JsonLogger({
        level: 'debug',
        stream: {
          write(chunk: string) {
            lines.push(chunk)
            return true
          },
        },
      }),
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  beforeEach(() => {
    lines = []
  })

  it('registers a user and returns no password material', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'igor@example.com', password: 'correct horse battery', name: 'Igor' })
      .expect(201)
    expect(res.body).toEqual({ id: expect.any(String), email: 'igor@example.com', name: 'Igor' })
    expect(JSON.stringify(res.body)).not.toContain('password')
  })

  it('rejects a duplicate email with the error attached to the email field', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'igor@example.com', password: 'correct horse battery', name: 'Igor' })
      .expect(422)
    expect(res.body.fields.email).toMatch(/already/i)
  })

  it('rejects a short password on the password field', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'other@example.com', password: 'short', name: 'Other' })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['password'])
  })

  it('logs in and sets an httpOnly session cookie', async () => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
      .expect(200)
    const cookie = res.headers['set-cookie'][0]
    expect(cookie).toMatch(/^quillet_session=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    // The harness runs on a plain-http BASE_URL, so `Secure` must be off — with
    // it on, no cookie would ever reach a local dashboard over http.
    expect(cookie).not.toMatch(/Secure/)
    // Without a Max-Age the browser drops it when the window closes, and the
    // store's 30-day absolute and 7-day idle expiries are unreachable.
    expect(cookie).toMatch(new RegExp(`Max-Age=${IDLE_TTL_SECONDS}\\b`))
  })

  it('rejects a login body of the wrong shape without reaching the database', async () => {
    // A mongo operator object where a string belongs. Unvalidated it used to
    // reach `email.trim()` and come back as a 500 with a stack trace in the log.
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: { $ne: null }, password: 'x' })
      .expect(422)

    expect(res.body.error).toBe('validation_failed')
    expect(res.body.fields.email).toEqual(expect.any(String))
    expect(records().filter((r) => r.level === 'error')).toEqual([])
  })

  it('refreshes the cookie on an authenticated request, so it expires with the session', async () => {
    const { cookie } = await registerAndLogin(ctx.app)

    const res = await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    // The guard slides the store's idle expiry forward on every request; the
    // cookie has to move with it or the browser forgets a live session.
    const refreshed = (res.headers['set-cookie'] as unknown as string[])[0]
    expect(refreshed).toMatch(/^quillet_session=/)
    expect(refreshed).toMatch(new RegExp(`Max-Age=${IDLE_TTL_SECONDS}\\b`))
  })

  it('gives the same generic message for a wrong password and an unknown email', async () => {
    const wrong = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'wrong' })
      .expect(401)
    const unknown = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong' })
      .expect(401)
    expect(wrong.body.message).toBe(unknown.body.message)
  })

  it('returns the current user for a valid session and 401 without one', async () => {
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
    const cookie = login.headers['set-cookie']

    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    await http().get('/api/v1/auth/me').expect(401)
  })

  it('invalidates the session on logout', async () => {
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
    const cookie = login.headers['set-cookie']

    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(401)
  })

  it('clears the cookie on logout instead of re-issuing it', async () => {
    const { cookie } = await registerAndLogin(ctx.app)

    const res = await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    // The guard refreshes the cookie on every authenticated request, logout
    // included, so the response must not leave that refresh standing next to
    // the instruction to delete it.
    const set = res.headers['set-cookie'] as unknown as string[]
    expect(set).toHaveLength(1)
    expect(set[0]).toMatch(/^quillet_session=;/)
  })

  it('rejects a session token that is not in redis', async () => {
    await http()
      .get('/api/v1/auth/me')
      .set('Cookie', ['quillet_session=not-a-real-token'])
      .expect(401)
  })

  it('hands later suites a signed-in user through the shared factory', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { name: 'Factory' })

    const res = await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    expect(res.body).toEqual({ id: user.id, email: user.email, name: 'Factory' })

    // A second call must not collide with the first on the unique email index.
    const other = await registerAndLogin(ctx.app)
    expect(other.user.email).not.toBe(user.email)
  })

  it('stores the session in redis and forgets it on logout', async () => {
    const { cookie } = await registerAndLogin(ctx.app)
    const token = /quillet_session=([^;]+)/.exec(cookie[0])?.[1]
    expect(token).toBeDefined()

    expect(await ctx.redis.get(`q:session:${token}`)).toContain('userId')
    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    expect(await ctx.redis.get(`q:session:${token}`)).toBeNull()
  })
})
