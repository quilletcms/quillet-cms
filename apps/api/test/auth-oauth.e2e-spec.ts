import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { GitHubProvider } from '../src/auth/oauth/github.provider'
import { GoogleProvider } from '../src/auth/oauth/google.provider'
import {
  GITHUB_PROVIDER,
  GOOGLE_PROVIDER,
  ProviderError,
  type Identity,
  type OAuthProvider,
  type ProviderName,
} from '../src/auth/oauth/provider'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A provider that answers from a table. `next` is what the next `identity()`
 * returns; `exchangeCode` accepts any code but `bad`.
 */
class StubProvider implements OAuthProvider {
  next: Identity
  constructor(
    readonly name: ProviderName,
    identity: Identity,
  ) {
    this.next = identity
  }
  authorizeUrl(state: string, redirectUri: string): string {
    return `https://${this.name}.test/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`
  }
  async exchangeCode(code: string): Promise<string> {
    if (code === 'bad') throw new ProviderError('refused')
    return `token-${code}`
  }
  async identity(): Promise<Identity> {
    return this.next
  }
}

const OCTOCAT: Identity = {
  id: '42',
  display: 'octocat',
  name: 'Octo Cat',
  email: 'octo@example.test',
  member: true,
}
const ADA: Identity = {
  id: 'g-1',
  display: 'example.test',
  name: 'Ada',
  email: 'ada@example.test',
  member: true,
}

const PROVIDER_ENV = {
  AUTH_GITHUB: 'on',
  AUTH_GITHUB_CLIENT_ID: 'cid',
  AUTH_GITHUB_CLIENT_SECRET: 'csecret',
  AUTH_GITHUB_ALLOWED_ORGS: 'acme',
  AUTH_GOOGLE: 'on',
  AUTH_GOOGLE_CLIENT_ID: 'gid',
  AUTH_GOOGLE_CLIENT_SECRET: 'gsecret',
  AUTH_GOOGLE_ALLOWED_DOMAINS: 'example.test',
}

const cookieHeader = (res: request.Response) => res.headers['set-cookie'] as unknown as string[]
const stateOf = (location: string) => new URL(location).searchParams.get('state') ?? ''

describe('sign in with a provider', () => {
  let ctx: TestApp
  let users: Model<UserDocument>
  const github = new StubProvider('github', OCTOCAT)
  const google = new StubProvider('google', ADA)
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: PROVIDER_ENV,
      overrides: [
        { provide: GITHUB_PROVIDER, useValue: github },
        { provide: GOOGLE_PROVIDER, useValue: google },
      ],
    })
    users = ctx.app.get(getModelToken(User.name))
  })
  afterAll(async () => {
    await ctx?.close()
  })
  beforeEach(async () => {
    github.next = OCTOCAT
    google.next = ADA
    await users.deleteMany({})
  })

  /** Starts the flow and returns what the callback needs. */
  async function start(name: ProviderName, redirect?: string) {
    const res = await http()
      .get(`/api/v1/auth/${name}${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`)
      .expect(302)
    return {
      cookie: cookieHeader(res),
      state: stateOf(res.headers.location),
      location: res.headers.location as string,
    }
  }

  async function finish(
    name: ProviderName,
    started: { cookie: string[]; state: string },
    code = 'good',
  ) {
    return http()
      .get(`/api/v1/auth/${name}/callback?code=${code}&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
  }

  it('reports both providers on options', async () => {
    const res = await http().get('/api/v1/auth/options').expect(200)
    expect(res.body).toEqual({ registration: 'open', github: true, google: true })
  })

  it.each(['github', 'google'] as const)(
    '%s: starts by setting a signed, short-lived cookie and redirecting with its state',
    async (name) => {
      const { cookie, state, location } = await start(name, '/p/acme')
      expect(state).toHaveLength(43) // 32 random bytes, base64url
      expect(location).toContain(
        encodeURIComponent('http://localhost:3000/api/v1/auth/' + name + '/callback'),
      )
      const line = cookie.find((c) => c.startsWith('quillet_oauth='))!
      expect(line).toMatch(/HttpOnly/)
      expect(line).toMatch(/SameSite=Lax/)
      expect(line).toMatch(/Path=\/api\/v1\/auth/)
      expect(line).toMatch(/Max-Age=600/)
      expect(decodeURIComponent(line)).toMatch(/quillet_oauth=s:/) // signed
    },
  )

  it.each(['github', 'google'] as const)(
    '%s: creates the account, signs in, and lands where asked',
    async (name) => {
      const started = await start(name, '/p/acme/content?tab=drafts')
      const res = await finish(name, started)
      expect(res.headers.location).toBe('/p/acme/content?tab=drafts')
      const session = cookieHeader(res).find((c) => c.startsWith('quillet_session='))!
      expect(session).toMatch(/HttpOnly/)
      expect(cookieHeader(res).find((c) => c.startsWith('quillet_oauth='))).toMatch(
        /Expires=Thu, 01 Jan 1970/,
      )
      const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
      const expected = name === 'github' ? OCTOCAT : ADA
      expect(me.body).toEqual({
        kind: 'user',
        id: expect.any(String),
        email: expected.email,
        name: expected.name,
        // A provider sign-in ends in the same session cookie a password does.
        via: 'session',
        // And in an account with no password, which the Account page offers to set.
        hasPassword: false,
      })
      const row = await users.findOne({ email: expected.email }).lean()
      expect(row?.passwordHash).toBeUndefined()
      if (name === 'github') expect(row?.github).toEqual({ id: 42, login: 'octocat' })
      else expect(row?.google).toEqual({ id: 'g-1' })
    },
  )

  it('lands on / when the redirect cannot be trusted', async () => {
    const started = await start('github', 'https://evil.example/steal')
    expect((await finish('github', started)).headers.location).toBe('/')
    const protocolRelative = await start('github', '//evil.example')
    expect((await finish('github', protocolRelative)).headers.location).toBe('/')
  })

  it('lands on / when the redirect is too long to travel in a cookie', async () => {
    const started = await start('github', '/p/' + 'a'.repeat(600))
    expect((await finish('github', started)).headers.location).toBe('/')
  })

  it('refuses a callback with no cookie, a stale state, or the other provider’s cookie', async () => {
    const started = await start('github')
    const noCookie = await http()
      .get(`/api/v1/auth/github/callback?code=good&state=${started.state}`)
      .expect(302)
    expect(noCookie.headers.location).toBe('/login?error=oauth_state&provider=github')
    const wrongState = await http()
      .get('/api/v1/auth/github/callback?code=good&state=nope')
      .set('Cookie', started.cookie)
      .expect(302)
    expect(wrongState.headers.location).toBe('/login?error=oauth_state&provider=github')
    const crossed = await http()
      .get(`/api/v1/auth/google/callback?code=good&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
    expect(crossed.headers.location).toBe('/login?error=oauth_state&provider=google')
    for (const res of [noCookie, wrongState, crossed]) {
      expect(cookieHeader(res)?.find((c) => c.startsWith('quillet_session='))).toBeUndefined()
    }
    expect(await users.countDocuments()).toBe(0)
  })

  it('says so when the person cancelled, and when the provider failed', async () => {
    const started = await start('github')
    const denied = await http()
      .get(`/api/v1/auth/github/callback?error=access_denied&state=${started.state}`)
      .set('Cookie', started.cookie)
      .expect(302)
    expect(denied.headers.location).toBe('/login?error=oauth_denied&provider=github')
    const again = await start('github')
    const failed = await finish('github', again, 'bad')
    expect(failed.headers.location).toBe('/login?error=oauth_failed&provider=github')
  })

  it('refuses an account with no verified email', async () => {
    github.next = { ...OCTOCAT, email: null }
    const res = await finish('github', await start('github'))
    expect(res.headers.location).toBe('/login?error=oauth_no_email&provider=github')
    expect(await users.countDocuments()).toBe(0)
  })

  it('refuses a non-member, even one who already has an account', async () => {
    await finish('github', await start('github')) // creates octocat
    github.next = { ...OCTOCAT, member: false }
    const res = await finish('github', await start('github'))
    expect(res.headers.location).toBe('/login?error=oauth_not_member&provider=github')
    expect(cookieHeader(res).find((c) => c.startsWith('quillet_session='))).toBeUndefined()
    expect(await users.countDocuments()).toBe(1)
  })

  it('links a password account by its verified email, and the password still works', async () => {
    const { user } = await registerAndLogin(ctx.app, {
      email: 'octo@example.test',
      password: 'correct horse battery',
    })
    const res = await finish('github', await start('github'))
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
    expect(me.body.id).toBe(user.id)
    expect((await users.findById(user.id).lean())?.github).toEqual({ id: 42, login: 'octocat' })
    await http()
      .post('/api/v1/auth/login')
      .send({ email: 'octo@example.test', password: 'correct horse battery' })
      .expect(200)
  })

  it('links the second provider onto the same row when the verified emails match', async () => {
    google.next = { ...ADA, email: 'octo@example.test' }
    await finish('github', await start('github'))
    await finish('google', await start('google'))
    const rows = await users.find({}).lean()
    expect(rows).toHaveLength(1)
    expect(rows[0].github).toEqual({ id: 42, login: 'octocat' })
    expect(rows[0].google).toEqual({ id: 'g-1' })
  })

  it('refuses a second GitHub account claiming a row that is already linked', async () => {
    await finish('github', await start('github')) // octo, github.id 42
    github.next = { ...OCTOCAT, id: '99', display: 'impostor' } // same verified email
    const res = await finish('github', await start('github'))
    expect(res.headers.location).toBe('/login?error=oauth_failed&provider=github')
    expect(cookieHeader(res).find((c) => c.startsWith('quillet_session='))).toBeUndefined()
    expect((await users.findOne({ email: 'octo@example.test' }).lean())?.github).toEqual({
      id: 42,
      login: 'octocat',
    })
  })

  it('matches by provider id on the next sign-in, even after the email changed', async () => {
    const first = await finish('github', await start('github'))
    const id = (await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(first)).expect(200))
      .body.id
    await users.updateOne({ _id: id }, { email: 'renamed@example.test' })
    github.next = { ...OCTOCAT, email: 'other@example.test' }
    const second = await finish('github', await start('github'))
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(second)).expect(200)
    expect(me.body).toEqual({
      kind: 'user',
      id,
      email: 'renamed@example.test',
      name: 'Octo Cat',
      via: 'session',
      hasPassword: false,
    })
    expect(await users.countDocuments()).toBe(1)
  })

  it('refuses a password for a provider-only account with the usual 401', async () => {
    await finish('github', await start('github'))
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'octo@example.test', password: 'anything at all here' })
      .expect(401)
    expect(res.body.message).toBe('That email and password do not match.')
  })
})

describe('the real providers are what the module builds', () => {
  let ctx: TestApp

  beforeAll(async () => {
    ctx = await withTestApp({ env: PROVIDER_ENV })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  // The one test that runs the factories in `auth.module.ts`; every other boot
  // replaces both by token. Nothing is called on them, so nothing leaves the
  // machine — what is asserted is that the configuration reaches a real provider.
  it('resolves each token to its provider class while the switch is on', () => {
    expect(ctx.app.get(GITHUB_PROVIDER)).toBeInstanceOf(GitHubProvider)
    expect(ctx.app.get(GOOGLE_PROVIDER)).toBeInstanceOf(GoogleProvider)
  })
})

describe('provider routes carry their own rate-limit budget', () => {
  let ctx: TestApp
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: { ...PROVIDER_ENV, AUTH_GOOGLE: 'off', AUTH_RATE_LIMIT: '2' },
      overrides: [{ provide: GITHUB_PROVIDER, useValue: new StubProvider('github', OCTOCAT) }],
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('turns the start route away once the per-address budget is spent', async () => {
    await http().get('/api/v1/auth/github').expect(302)
    await http().get('/api/v1/auth/github').expect(302)
    await http().get('/api/v1/auth/github').expect(429)
  })

  it('counts the callback on its own budget, per handler', async () => {
    // A garbage callback costs no upstream call, but it must still be counted.
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(302)
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(302)
    await http().get('/api/v1/auth/github/callback?code=x&state=y').expect(429)
  })
})

describe('sign in with a provider while registration is closed', () => {
  let ctx: TestApp
  const github = new StubProvider('github', OCTOCAT)
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => {
    ctx = await withTestApp({
      env: { ...PROVIDER_ENV, AUTH_GOOGLE: 'off', AUTH_REGISTRATION: 'closed' },
      overrides: [{ provide: GITHUB_PROVIDER, useValue: github }],
    })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  const finish = async () => {
    const started = await http().get('/api/v1/auth/github').expect(302)
    return http()
      .get(`/api/v1/auth/github/callback?code=good&state=${stateOf(started.headers.location)}`)
      .set('Cookie', cookieHeader(started))
      .expect(302)
  }
  const users = () => ctx.app.get<Model<UserDocument>>(getModelToken(User.name))

  it('refuses an organisation member who has no account yet, and creates none', async () => {
    const res = await finish()
    expect(res.headers.location).toBe('/login?error=oauth_no_account&provider=github')
    expect(res.headers['set-cookie'] ?? []).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^quillet_session=[^;]/)]),
    )
    expect(await users().countDocuments({ email: 'octo@example.test' })).toBe(0)
  })

  it('still signs an existing account in, linking it by its verified email', async () => {
    // `registerAndLogin` cannot be used here: it registers. Write the row.
    const existing = await users().create({ email: 'octo@example.test', name: 'Octo' })
    const res = await finish()
    expect(res.headers.location).toBe('/')
    const me = await http().get('/api/v1/auth/me').set('Cookie', cookieHeader(res)).expect(200)
    expect(me.body.id).toBe(existing._id.toString())
    expect((await users().findById(existing._id).lean())?.github).toEqual({
      id: 42,
      login: 'octocat',
    })
  })

  it('answers 404 for a provider that is off, and options says so', async () => {
    await http().get('/api/v1/auth/google').expect(404)
    await http().get('/api/v1/auth/google/callback?code=x&state=y').expect(404)
    expect((await http().get('/api/v1/auth/options').expect(200)).body).toEqual({
      registration: 'closed',
      github: true,
      google: false,
    })
  })
})
