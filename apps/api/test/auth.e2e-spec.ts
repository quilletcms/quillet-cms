import { getModelToken } from '@nestjs/mongoose'
import * as argon2 from 'argon2'
import type { Model } from 'mongoose'
import request from 'supertest'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { SessionStore } from '../src/auth/session.store'
import { JsonLogger } from '../src/common/logging/logger'
import { NOT_YOUR_PASSWORD } from '../src/auth/auth.service'
import { TOKEN_CANNOT_CHANGE_PASSWORD } from '../src/auth/auth.controller'
import { basicAuth, createKey, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

/** The session cookie's own lifetime: the store's 7-day idle expiry. */
const IDLE_TTL_SECONDS = 60 * 60 * 24 * 7

/**
 * The session token inside a `Set-Cookie` line.
 *
 * The cookie is signed, so its value is `s:<token>.<signature>`,
 * percent-encoded. A test that wants the token itself — to look the session up
 * in redis, or to replay it without the signature — has to unwrap it, and
 * doing so here means a change to how the cookie is carried is one edit.
 */
function tokenOf(setCookie: string): string {
  const value = decodeURIComponent(/quillet_session=([^;]+)/.exec(setCookie)?.[1] ?? '')
  const signed = /^s:(.+)\.[^.]+$/.exec(value)
  if (!signed) throw new Error(`not a signed session cookie: ${value}`)
  return signed[1]
}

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

  it('signs the cookie, so nothing can be presented as a session that was not issued', async () => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
      .expect(200)
    // `s:` is what a signed cookie's value starts with, percent-encoded on the
    // wire. `SESSION_SECRET` is what signs it, which is what the documentation
    // has always claimed it was for.
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/^quillet_session=s%3A/)
  })

  it('treats an unsigned or tampered cookie exactly as it treats no cookie', async () => {
    const { cookie } = await registerAndLogin(ctx.app)
    const token = tokenOf(cookie[0])
    // The token is genuinely live: presented the way it was issued, it works.
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)

    const none = await http().get('/api/v1/auth/me').expect(401)
    const unsigned = await http()
      .get('/api/v1/auth/me')
      .set('Cookie', [`quillet_session=${token}`])
      .expect(401)
    const tampered = await http()
      .get('/api/v1/auth/me')
      .set('Cookie', [`quillet_session=s%3A${token}.not-the-signature`])
      .expect(401)
    // The same answer, down to the message: a caller learns nothing about why
    // its cookie was refused, and a stolen token is not a session on its own.
    expect(unsigned.body).toEqual(none.body)
    expect(tampered.body).toEqual(none.body)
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
    expect(res.body).toEqual({
      kind: 'user',
      id: user.id,
      email: user.email,
      name: 'Factory',
      via: 'session',
      // Registered with one, so the Account page offers to change it.
      hasPassword: true,
    })

    // A second call must not collide with the first on the unique email index.
    const other = await registerAndLogin(ctx.app)
    expect(other.user.email).not.toBe(user.email)
  })

  it('stores the session in redis and forgets it on logout', async () => {
    const { cookie } = await registerAndLogin(ctx.app)
    const token = tokenOf(cookie[0])

    expect(await ctx.redis.get(`session:${token}`)).toContain('userId')
    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    expect(await ctx.redis.get(`session:${token}`)).toBeNull()
  })

  it('ends every session of one person and nobody else’s', async () => {
    const ann = await registerAndLogin(ctx.app, { email: 'ann-sessions@example.test' })
    const second = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'ann-sessions@example.test', password: 'correct horse battery staple' })
    const bob = await registerAndLogin(ctx.app)

    const ended = await ctx.app.get(SessionStore).destroyAllFor(ann.user.id)

    expect(ended).toBe(2)
    await http().get('/api/v1/auth/me').set('Cookie', ann.cookie).expect(401)
    await http().get('/api/v1/auth/me').set('Cookie', second.headers['set-cookie']).expect(401)
    await http().get('/api/v1/auth/me').set('Cookie', bob.cookie).expect(200)
    expect(await ctx.app.get(SessionStore).destroyAllFor(ann.user.id)).toBe(0)
  })

  it('says registration is open and no provider is on, by default', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body).toEqual({ registration: 'open', github: false, google: false })
  })
})

describe('auth with registration closed', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({ env: { AUTH_REGISTRATION: 'closed' } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('answers 404 before it looks at the body', async () => {
    const res = await http().post('/api/v1/auth/register').send({ nonsense: true }).expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'Registration is closed.' })
  })

  it('reports it on options', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body.registration).toBe('closed')
  })

  it('still signs an existing account in', async () => {
    // `registerAndLogin` cannot be used here: it registers. Write the row.
    const users = ctx.app.get<Model<UserDocument>>(getModelToken(User.name))
    await users.create({
      email: 'kept@example.test',
      name: 'Kept',
      passwordHash: await argon2.hash('correct horse battery', { type: argon2.argon2id }),
    })
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'kept@example.test', password: 'correct horse battery' })
      .expect(200)
  })
})

describe('changing a password', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  const users = () => ctx.app.get<Model<UserDocument>>(getModelToken(User.name))

  const CURRENT = 'correct horse battery staple'
  const NEXT = 'a different long passphrase'

  const login = (email: string, password: string) =>
    http().post('/api/v1/auth/login').send({ email, password })

  beforeAll(async () => {
    ctx = await withTestApp()
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('stores the new password and stops accepting the old one', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })

    await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: CURRENT, newPassword: NEXT })
      .expect(204)

    await login(user.email, CURRENT).expect(401)
    await login(user.email, NEXT).expect(200)
    // And the session that made the change is still signed in.
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
  })

  it('refuses a wrong current password on that field and changes nothing', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: 'not it, and long enough', newPassword: NEXT })
      .expect(422)
    expect(res.body.error).toBe('validation_failed')
    expect(res.body.fields).toEqual({ currentPassword: NOT_YOUR_PASSWORD })

    await login(user.email, CURRENT).expect(200)
    await login(user.email, NEXT).expect(401)
  })

  it('holds the new password to the rule registration enforces', async () => {
    const { cookie } = await registerAndLogin(ctx.app, { password: CURRENT })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: CURRENT, newPassword: 'short' })
      .expect(422)
    expect(res.body.fields).toEqual({ newPassword: 'Use at least 12 characters.' })
  })

  it('refuses a body of the wrong shape before it verifies anything', async () => {
    const { cookie } = await registerAndLogin(ctx.app, { password: CURRENT })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: { $ne: null }, newPassword: NEXT })
      .expect(422)
    expect(res.body.fields.currentPassword).toEqual(expect.any(String))
  })

  it('will not set the same password again', async () => {
    const { cookie } = await registerAndLogin(ctx.app, { password: CURRENT })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: CURRENT, newPassword: CURRENT })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['newPassword'])
  })

  it('lets an account that signs in with a provider set a first password, with no current one', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })
    // What a GitHub or Google sign-in leaves behind (design §5.5): a row with
    // no hash at all. The session it is holding is a real one.
    await users().updateOne({ _id: user.id }, { $unset: { passwordHash: 1 } })
    const before = await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    expect(before.body.hasPassword).toBe(false)

    await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ newPassword: NEXT })
      .expect(204)

    // The session is the proof here, as it is for minting a token: from now
    // on the email and the password are a way in too.
    await login(user.email, NEXT).expect(200)
    const after = await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    expect(after.body.hasPassword).toBe(true)
  })

  it('ignores a current password an account without one sends anyway', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })
    await users().updateOne({ _id: user.id }, { $unset: { passwordHash: 1 } })

    await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: 'whatever was typed here', newPassword: NEXT })
      .expect(204)
    await login(user.email, NEXT).expect(200)
  })

  it('asks for the current password the second time, once there is one', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })
    await users().updateOne({ _id: user.id }, { $unset: { passwordHash: 1 } })
    await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ newPassword: NEXT })
      .expect(204)

    const LATER = 'yet another long passphrase'
    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ newPassword: LATER })
      .expect(422)
    expect(res.body.fields).toEqual({ currentPassword: 'Enter your current password.' })
    await login(user.email, LATER).expect(401)

    await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: NEXT, newPassword: LATER })
      .expect(204)
    await login(user.email, LATER).expect(200)
  })

  it('still asks an account that has a password for it', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ newPassword: NEXT })
      .expect(422)
    expect(res.body.fields).toEqual({ currentPassword: 'Enter your current password.' })
    await login(user.email, CURRENT).expect(200)
    await login(user.email, NEXT).expect(401)
  })

  it('answers a session whose account is gone as auth/me does: not signed in', async () => {
    const { cookie, user } = await registerAndLogin(ctx.app, { password: CURRENT })
    await users().deleteOne({ _id: user.id })

    const res = await http()
      .post('/api/v1/auth/password')
      .set('Cookie', cookie)
      .send({ currentPassword: CURRENT, newPassword: NEXT })
      .expect(401)
    expect(res.body.message).toBe('Sign in to continue.')
  })

  it('is session only: a personal access token and an API key are both refused', async () => {
    const { cookie } = await registerAndLogin(ctx.app, { password: CURRENT })
    const minted = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', cookie)
      .send({ name: 'laptop' })
      .expect(201)
    const byToken = await http()
      .post('/api/v1/auth/password')
      .set('Authorization', basicAuth(minted.body.tokenId, minted.body.secret))
      .send({ currentPassword: CURRENT, newPassword: NEXT })
      .expect(403)
    expect(byToken.body.message).toBe(TOKEN_CANNOT_CHANGE_PASSWORD)

    const project = await createProject(ctx.app, cookie)
    const key = await createKey(ctx.app, cookie, project.slug, { name: 'CI' })
    await http()
      .post('/api/v1/auth/password')
      .set('Authorization', basicAuth(key.keyId, key.secret))
      .send({ currentPassword: CURRENT, newPassword: NEXT })
      .expect(403)

    await http()
      .post('/api/v1/auth/password')
      .send({ currentPassword: CURRENT, newPassword: NEXT })
      .expect(401)
  })
})

describe('changing a password is rate limited', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({ env: { AUTH_RATE_LIMIT: '2' } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('counts attempts against the auth budget, like login', async () => {
    // Register and login each spend one hit of their own handler's budget;
    // this handler's two are still unspent.
    const { cookie } = await registerAndLogin(ctx.app)
    const attempt = () =>
      http()
        .post('/api/v1/auth/password')
        .set('Cookie', cookie)
        .send({ currentPassword: 'wrong, but long enough', newPassword: 'another long passphrase' })
    await attempt().expect(422)
    await attempt().expect(422)
    const res = await attempt().expect(429)
    expect(res.body.error).toBe('rate_limited')
  })
})
