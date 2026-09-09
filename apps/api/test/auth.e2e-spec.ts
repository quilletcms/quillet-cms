import request from 'supertest'
import { registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

describe('auth', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp()
  })
  afterAll(async () => {
    await ctx?.close()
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
