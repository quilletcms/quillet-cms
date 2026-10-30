import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { User, type UserDocument } from '../src/auth/schemas/user.schema'
import { INVALID_KEY } from '../src/keys/guards/api-key.guard'
import { bearerOf, bearerTokenCredentials } from '../src/auth/guards/personal-token.guard'
import {
  PersonalToken,
  type PersonalTokenDocument,
} from '../src/auth/personal-tokens/schemas/personal-token.schema'
import { TOKEN_CANNOT_MANAGE_TOKENS } from '../src/auth/personal-tokens/personal-tokens.controller'
import { PersonalTokensService } from '../src/auth/personal-tokens/personal-tokens.service'
import { assets, basicAuth, createKey, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp } from './setup'

type MintedToken = {
  id: string
  tokenId: string
  name: string
  app: string | null
  scopes: string[] | null
  clientId: string | null
  secret: string
  expiresAt: string | null
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
}

describe('personal access tokens', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  /** The owner of `quillet`, and a second person with a token of their own. */
  let cookie: string[]
  let otherCookie: string[]

  /** The owner's working token, minted once and used by most of the tests. */
  let token: MintedToken
  const asToken = (minted: { tokenId: string; secret: string }) =>
    basicAuth(minted.tokenId, minted.secret)

  /** The rows themselves, for the states no route can put a token into. */
  const tokens = () => ctx.app.get<Model<PersonalTokenDocument>>(getModelToken(PersonalToken.name))

  /**
   * Ages what *this process* last noted for `tokenId`, alongside the row.
   *
   * `recordUse` takes the later of the row's value and its own map, precisely
   * so that an unawaited write cannot be overtaken and written twice — so a
   * test that aged only the row would be asking the service to ignore what it
   * remembers, which is not a thing that happens in production either.
   */
  const ageNote = (tokenId: string, at: Date) => {
    const service = ctx.app.get(PersonalTokensService) as unknown as { noted: Map<string, number> }
    service.noted.set(tokenId, at.getTime())
  }

  async function mint(as: string[], name: string, expiresIn?: string): Promise<MintedToken> {
    const res = await http()
      .post('/api/v1/auth/tokens')
      .set('Cookie', as)
      .send(expiresIn === undefined ? { name } : { name, expiresIn })
      .expect(201)
    return res.body as MintedToken
  }

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    await createProject(ctx.app, cookie, { slug: 'quillet', name: 'Quillet' })
    otherCookie = (await registerAndLogin(ctx.app)).cookie
    token = await mint(cookie, 'laptop')
  })
  afterAll(async () => {
    await ctx?.close()
  })

  describe('minting', () => {
    it('returns the secret exactly once, and never again', async () => {
      const minted = await mint(cookie, 'CI for docs-site', '90d')
      expect(minted.tokenId).toMatch(/^qt_/)
      expect(minted.secret).toMatch(/^qs_/)
      // 90 days, computed by the server: the request named a choice, not a date.
      const days = (Date.parse(minted.expiresAt!) - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(89)
      expect(days).toBeLessThan(91)

      const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      const listed = (list.body as MintedToken[]).find((row) => row.id === minted.id)
      expect(listed).toMatchObject({ tokenId: minted.tokenId, name: 'CI for docs-site' })
      expect(listed).not.toHaveProperty('secret')
    })

    it('has no expiry unless one was chosen', async () => {
      const minted = await mint(cookie, 'forever')
      expect(minted.expiresAt).toBeNull()
      expect((await mint(cookie, 'explicitly forever', undefined)).expiresAt).toBeNull()
    })

    it('lists the newest first, revoked ones included', async () => {
      const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      const created = (list.body as MintedToken[]).map((row) => Date.parse(row.createdAt))
      expect(created).toEqual([...created].sort((a, b) => b - a))
    })

    it('refuses a nameless token and an expiry it does not offer', async () => {
      const nameless = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: '   ' })
        .expect(422)
      expect(nameless.body.fields.name).toEqual(expect.any(String))

      const forever = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'ten years', expiresIn: '3650d' })
        .expect(422)
      expect(forever.body.fields.expiresIn).toMatch(/30d/)
    })

    it('shows nobody else’s tokens', async () => {
      const mine = await http().get('/api/v1/auth/tokens').set('Cookie', otherCookie).expect(200)
      expect(mine.body).toEqual([])
    })
  })

  describe('authenticating as the person', () => {
    it('reads what the session reads', async () => {
      const bySession = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Cookie', cookie)
        .expect(200)
      const byToken = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(token))
        .expect(200)
      expect(byToken.body).toEqual(bySession.body)
    })

    it('satisfies an owner route, which is the whole point of it', async () => {
      // `OWNER_IS_A_PERSON` refuses this to every API key. A token is a person,
      // so it is not refused — that is the gap the feature exists to close.
      await http()
        .post('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(token))
        .send({ key: 'staging', name: 'Staging' })
        .expect(201)
    })

    it('says how it is signed in', async () => {
      const bySession = await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
      const byToken = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', asToken(token))
        .expect(200)
      expect(bySession.body).toMatchObject({ kind: 'user', via: 'session' })
      expect(byToken.body).toEqual({ ...bySession.body, via: 'token' })
    })

    it('is nobody else: a second person’s token sees their own projects', async () => {
      const theirs = await mint(otherCookie, 'their laptop')
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(theirs))
        .expect(404)
    })

    it('answers 204 to logout and goes on working', async () => {
      await http().post('/api/v1/auth/logout').set('Authorization', asToken(token)).expect(204)
      await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    })

    it('notes that it was used', async () => {
      const minted = await mint(cookie, 'used once')
      const before = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      expect(
        (before.body as MintedToken[]).find((row) => row.id === minted.id)!.lastUsedAt,
      ).toBeNull()

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(200)

      // The write is deliberately not awaited by the request that triggers it,
      // so the assertion waits for it rather than assuming it has landed.
      const used = await poll(async () => {
        const row = await tokens().findById(minted.id).exec()
        return row?.lastUsedAt ?? null
      })
      expect(used).toBeInstanceOf(Date)
    })

    it('moves that note forward once it is stale, rather than only setting it once', async () => {
      const minted = await mint(cookie, 'used again')
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(200)
      const first = await poll(async () => {
        const row = await tokens().findById(minted.id).exec()
        return row?.lastUsedAt ?? null
      })
      expect(first).toBeInstanceOf(Date)

      // A second use inside the resolution window writes nothing at all — that
      // is the whole point of the window — so the row is aged past it by hand,
      // which is the only way to ask this question without waiting a minute.
      // The process's own note has to move with it, because "recent enough" is
      // the later of the two (see `recordUse`).
      const aged = new Date(Date.now() - 5 * 60_000)
      await tokens()
        .updateOne({ _id: minted.id }, { $set: { lastUsedAt: aged } })
        .exec()
      ageNote(minted.tokenId, aged)

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(200)

      const second = await poll(async () => {
        const row = await tokens().findById(minted.id).exec()
        const at = row?.lastUsedAt ?? null
        return at && at.getTime() > aged.getTime() ? at : null
      })
      expect(second).not.toBeNull()
      expect(second!.getTime()).toBeGreaterThan(aged.getTime())
      // And it really did advance past where it was the first time round.
      expect(second!.getTime()).toBeGreaterThanOrEqual(first!.getTime())
    })
  })

  /**
   * The same token, spelled the way an OAuth client sends one: RFC 6750's
   * `token68` has no room for Basic's colon, so the two halves are joined with
   * a dot instead (design §5.4).
   */
  describe('as a bearer', () => {
    it('authenticates with Authorization: Bearer tokenId.secret', async () => {
      const res = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${bearerOf(token.tokenId, token.secret)}`)
        .expect(200)
      expect(res.body).toMatchObject({ kind: 'user', via: 'token' })
      // And on a project route, which is where `ActorGuard` has to route it.
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', `Bearer ${token.tokenId}.${token.secret}`)
        .expect(200)
    })

    it('splits at the first dot only', () => {
      expect(bearerOf('qt_a', 'qs_b')).toBe('qt_a.qs_b')
      expect(bearerTokenCredentials('Bearer qt_a.qs_b.c')).toEqual({
        keyId: 'qt_a',
        secret: 'qs_b.c',
      })
      expect(bearerTokenCredentials('bearer qt_a.qs_b')).toEqual({ keyId: 'qt_a', secret: 'qs_b' })
      expect(bearerTokenCredentials('Bearer qk_a.qs_b')).toBeNull()
      expect(bearerTokenCredentials('Bearer qt_a')).toBeNull()
      expect(bearerTokenCredentials('Bearer qt_a.')).toBeNull()
      expect(bearerTokenCredentials('Bearer .qs_b')).toBeNull()
      expect(bearerTokenCredentials(basicAuth('qt_a', 'qs_b'))).toBeNull()
      expect(bearerTokenCredentials(undefined)).toBeNull()
    })

    it('refuses a bearer for a revoked token with INVALID_KEY', async () => {
      const minted = await mint(cookie, 'revoked bearer')
      const bearer = `Bearer ${bearerOf(minted.tokenId, minted.secret)}`
      await http().get('/api/v1/auth/me').set('Authorization', bearer).expect(200)

      await http().delete(`/api/v1/auth/tokens/${minted.id}`).set('Cookie', cookie).expect(204)

      const refused = await http().get('/api/v1/auth/me').set('Authorization', bearer).expect(401)
      expect(refused.body.message).toBe(INVALID_KEY)
    })

    it('answers a wrong secret as a credential failure, not as nobody signed in', async () => {
      const refused = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', `Bearer ${bearerOf(token.tokenId, 'qs_not-the-secret')}`)
        .expect(401)
      expect(refused.body.message).toBe(INVALID_KEY)
    })
  })

  describe('a token may not manage tokens', () => {
    it('refuses to mint, list or revoke, and says a session is needed', async () => {
      for (const attempt of [
        http().get('/api/v1/auth/tokens').set('Authorization', asToken(token)),
        http()
          .post('/api/v1/auth/tokens')
          .set('Authorization', asToken(token))
          .send({ name: 'a successor' }),
        http().delete(`/api/v1/auth/tokens/${token.id}`).set('Authorization', asToken(token)),
      ]) {
        const res = await attempt.expect(403)
        expect(res.body.message).toBe(TOKEN_CANNOT_MANAGE_TOKENS)
        expect(res.body.message).toMatch(/Sign in/)
      }
    })

    it('refuses an API key the same way, because a key is not a person at all', async () => {
      const key = await createKey(ctx.app, cookie, 'quillet', { name: 'CI' })
      await http()
        .get('/api/v1/auth/tokens')
        .set('Authorization', basicAuth(key.keyId, key.secret))
        .expect(403)
    })

    it('is a different answer from auth/me, which names any credential', async () => {
      // A key cannot manage tokens and has no account to manage — but it is
      // still somebody, and `auth/me` is the route that says who. A CLI asks
      // this to print what it was handed, whichever of the two it holds.
      const key = await createKey(ctx.app, cookie, 'quillet', {
        name: 'Nightly',
        scopes: ['content:read', 'content:write'],
        env: 'prod',
      })
      const asKey = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', basicAuth(key.keyId, key.secret))
        .expect(200)
      expect(asKey.body).toEqual({
        kind: 'key',
        keyId: key.keyId,
        name: 'Nightly',
        project: 'quillet',
        env: 'prod',
        scopes: ['content:read', 'content:write'],
      })

      const asPerson = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', asToken(token))
        .expect(200)
      expect(asPerson.body).toMatchObject({ kind: 'user', via: 'token' })
    })

    it('does not name a delivery key, which has no business on this API at all', async () => {
      const website = await createKey(ctx.app, cookie, 'quillet', {
        name: 'Website',
        kind: 'delivery',
        env: 'prod',
        scopes: ['content:read'],
      })
      const refused = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', basicAuth(website.keyId, website.secret))
        .expect(403)
      // The same sentence every other management route gives it: a delivery
      // key ships inside a website's bundle, so `/d/v1` is the whole of what
      // it may reach — and a route that named it would be one more thing
      // somebody who lifted it out of that bundle could learn.
      expect(refused.body.message).toMatch(/delivery/i)
    })
  })

  describe('when a token stops working', () => {
    it('refuses it the moment it is revoked', async () => {
      const minted = await mint(cookie, 'revoked')
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(200)

      await http().delete(`/api/v1/auth/tokens/${minted.id}`).set('Cookie', cookie).expect(204)

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(401)
      // The row stays, with the moment it stopped working on it: a revoked
      // token is the evidence of what a leak could have touched.
      const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      const listed = (list.body as MintedToken[]).find((row) => row.id === minted.id)
      expect(listed?.revokedAt).toEqual(expect.any(String))

      // Idempotent, and the first moment survives.
      await http().delete(`/api/v1/auth/tokens/${minted.id}`).set('Cookie', cookie).expect(204)
      const again = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      expect((again.body as MintedToken[]).find((row) => row.id === minted.id)?.revokedAt).toBe(
        listed?.revokedAt,
      )
    })

    it('refuses it once it has expired', async () => {
      const minted = await mint(cookie, 'expired', '30d')
      // No route can put a token into this state — the expiry is computed from
      // a closed set of choices, all of them ahead of us — so the row is moved
      // back by hand, which is the only reason this suite touches the model.
      await tokens()
        .updateOne({ _id: minted.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } })
        .exec()

      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(401)
    })

    it('stops working when the person it belongs to is gone', async () => {
      const doomed = await registerAndLogin(ctx.app)
      const theirs = await mint(doomed.cookie, 'goes with them')
      await http().get('/api/v1/auth/me').set('Authorization', asToken(theirs)).expect(200)

      await ctx.app
        .get<Model<UserDocument>>(getModelToken(User.name))
        .deleteOne({ _id: doomed.user.id })
        .exec()

      await http().get('/api/v1/auth/me').set('Authorization', asToken(theirs)).expect(401)
    })
  })

  describe('what a stranger is told', () => {
    it('gives a wrong secret, an unknown id and a key’s miss the same answer', async () => {
      const wrong = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', basicAuth(token.tokenId, 'qs_not-the-secret'))
        .expect(401)
      const unknown = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', basicAuth('qt_nothing-was-ever-minted', 'qs_whatever'))
        .expect(401)
      const noSuchKey = await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', basicAuth('qk_nothing-was-ever-minted', 'qs_whatever'))
        .expect(401)

      expect(wrong.body.message).toBe(INVALID_KEY)
      expect(unknown.body).toEqual(wrong.body)
      // Down to the word: which collection the credential was looked for in is
      // not something a stranger gets to learn from the answer.
      expect(noSuchKey.body).toEqual(wrong.body)
    })

    it('is not a delivery credential', async () => {
      const refused = await http()
        .get('/d/v1/quillet/prod/content/landing')
        .set('Authorization', asToken(token))
        .expect(401)
      const stranger = await http()
        .get('/d/v1/quillet/prod/content/landing')
        .set('Authorization', basicAuth('qk_nothing-was-ever-minted', 'qs_whatever'))
        .expect(401)
      // `/d/v1` looks a token up among the delivery keys, finds nothing, and
      // says exactly what it says to anybody else holding a credential it does
      // not know — the token is not a key, and the surface never learns of it.
      expect(refused.body).toEqual(stranger.body)
    })

    it('cannot open a private file’s bytes, and is told nothing about it', async () => {
      const closed = (
        await assets(ctx.app, cookie, 'quillet')
          .upload('wide.png', { visibility: 'private' })
          .expect(201)
      ).body as { id: string }

      const refused = await http()
        .get(`/d/v1/quillet/assets/${closed.id}`)
        .set('Authorization', asToken(token))
        .expect(404)
      const unknown = await http()
        .get('/d/v1/quillet/assets/zzzzzzzzzzzzzzzzzzzzzzzzzz')
        .set('Authorization', asToken(token))
        .expect(404)

      // The bytes route falls back to a *delivery key* when the signed token in
      // the URL is missing; a personal token is not one, so the file it may
      // open through the management API is a file it cannot name here. Byte for
      // byte what an id that never existed gets, `no-store` included, so a miss
      // is never the copy a CDN keeps and never says which ids are real.
      expect(refused.body).toEqual(unknown.body)
      expect(refused.headers['cache-control']).toBe('no-store')
      expect(unknown.headers['cache-control']).toBe('no-store')
    })

    it('refuses the token routes to a caller with no credential at all', async () => {
      await http().get('/api/v1/auth/tokens').expect(401)
      await http().post('/api/v1/auth/tokens').send({ name: 'nope' }).expect(401)
      await http().delete(`/api/v1/auth/tokens/${token.id}`).expect(401)
    })
  })

  /**
   * A token minted for an AI assistant — Claude, ChatGPT — that reaches the
   * API through an MCP server. The same credential as any other token, with
   * `app` saying which application it was minted for, so the dashboard can list
   * the connections apart from the terminal's tokens and cut one off on its own.
   */
  describe('connected apps', () => {
    it('remembers which app a token was minted for, and none when it was not', async () => {
      const res = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'Claude Desktop', app: 'claude-desktop', expiresIn: '90d' })
        .expect(201)
      const minted = res.body as MintedToken
      expect(minted).toMatchObject({ name: 'Claude Desktop', app: 'claude-desktop' })
      expect(minted.tokenId).toMatch(/^qt_/)

      const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      const rows = list.body as MintedToken[]
      expect(rows.find((row) => row.id === minted.id)).toMatchObject({ app: 'claude-desktop' })
      // The terminal's token, minted without naming an app, says so.
      expect(rows.find((row) => row.id === token.id)).toMatchObject({ app: null })
    })

    it('mints a scoped token for a named app', async () => {
      const minted = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'Claude', app: 'Claude', scopes: ['content:read', 'content:write'] })
        .expect(201)
      expect(minted.body).toMatchObject({
        app: 'Claude',
        scopes: ['content:read', 'content:write'],
        clientId: null,
      })
    })

    it('leaves a terminal token unscoped', async () => {
      expect(token).toMatchObject({ app: null, scopes: null, clientId: null })
    })

    it('refuses an unknown scope and an empty scope list, under scopes', async () => {
      const bad = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'x', scopes: ['admin'] })
        .expect(422)
      expect(bad.body.fields.scopes).toMatch(/content:read/)
      await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'x', scopes: [] })
        .expect(422)
      const twice = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'x', scopes: ['content:read', 'content:read'] })
        .expect(422)
      expect(twice.body.fields).toHaveProperty('scopes')
    })

    it('caps the app name at 64 characters', async () => {
      await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'x', app: 'a'.repeat(65) })
        .expect(422)
    })

    it('signs the app out the moment its token is revoked', async () => {
      const res = await http()
        .post('/api/v1/auth/tokens')
        .set('Cookie', cookie)
        .send({ name: 'ChatGPT', app: 'chatgpt' })
        .expect(201)
      const minted = res.body as MintedToken
      // Connected: the app is the person, on every request it makes.
      const me = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', asToken(minted))
        .expect(200)
      expect(me.body).toMatchObject({ kind: 'user', via: 'token' })
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(200)

      await http().delete(`/api/v1/auth/tokens/${minted.id}`).set('Cookie', cookie).expect(204)

      // The very next request, whatever it is, is refused — there is no session
      // behind a token to linger, so nothing has to time out.
      const refused = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', asToken(minted))
        .expect(401)
      expect(refused.body.message).toBe(INVALID_KEY)
      await http()
        .get('/api/v1/projects/quillet/environments')
        .set('Authorization', asToken(minted))
        .expect(401)

      const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
      expect((list.body as MintedToken[]).find((row) => row.id === minted.id)).toMatchObject({
        app: 'chatgpt',
        revokedAt: expect.any(String),
      })
    })

    describe('removing a token for good', () => {
      it('refuses a token that still works, and says to revoke it first', async () => {
        const live = await mint(cookie, 'still connected')
        const res = await http()
          .post(`/api/v1/auth/tokens/${live.id}/remove`)
          .set('Cookie', cookie)
          .expect(409)
        expect(res.body).toEqual({
          error: 'not_revoked',
          message: expect.stringMatching(/[Rr]evoke/),
        })
        // Still there, and still working.
        await http().get('/api/v1/auth/me').set('Authorization', asToken(live)).expect(200)
      })

      it('removes a revoked token from the list', async () => {
        const gone = await mint(cookie, 'an old connection')
        await http().delete(`/api/v1/auth/tokens/${gone.id}`).set('Cookie', cookie).expect(204)
        await http().post(`/api/v1/auth/tokens/${gone.id}/remove`).set('Cookie', cookie).expect(204)

        const list = await http().get('/api/v1/auth/tokens').set('Cookie', cookie).expect(200)
        expect((list.body as MintedToken[]).find((row) => row.id === gone.id)).toBeUndefined()
        // Removing what is already gone is a 404, as an id that never existed is.
        await http().post(`/api/v1/auth/tokens/${gone.id}/remove`).set('Cookie', cookie).expect(404)
        await http().get('/api/v1/auth/me').set('Authorization', asToken(gone)).expect(401)
      })

      it('is a 404 for somebody else’s, and a 403 for a token or a key', async () => {
        const theirs = await mint(otherCookie, 'theirs, revoked')
        await http()
          .delete(`/api/v1/auth/tokens/${theirs.id}`)
          .set('Cookie', otherCookie)
          .expect(204)
        const stranger = await http()
          .post(`/api/v1/auth/tokens/${theirs.id}/remove`)
          .set('Cookie', cookie)
          .expect(404)
        const nonsense = await http()
          .post('/api/v1/auth/tokens/not-an-id/remove')
          .set('Cookie', cookie)
          .expect(404)
        expect(stranger.body).toEqual(nonsense.body)

        const byToken = await http()
          .post(`/api/v1/auth/tokens/${theirs.id}/remove`)
          .set('Authorization', asToken(token))
          .expect(403)
        expect(byToken.body.message).toBe(TOKEN_CANNOT_MANAGE_TOKENS)
        await http().post(`/api/v1/auth/tokens/${theirs.id}/remove`).expect(401)
      })
    })
  })

  describe('revoking somebody else’s', () => {
    it('is a 404, exactly as an id that never existed is', async () => {
      const theirs = await mint(otherCookie, 'not yours')
      const stranger = await http()
        .delete(`/api/v1/auth/tokens/${theirs.id}`)
        .set('Cookie', cookie)
        .expect(404)
      const nothing = await http()
        .delete('/api/v1/auth/tokens/66f1c0b8a1b2c3d4e5f60718')
        .set('Cookie', cookie)
        .expect(404)
      const nonsense = await http()
        .delete('/api/v1/auth/tokens/not-an-id')
        .set('Cookie', cookie)
        .expect(404)
      expect(stranger.body).toEqual(nothing.body)
      expect(nonsense.body).toEqual(nothing.body)

      // And it is still theirs, and still works.
      await http().get('/api/v1/auth/me').set('Authorization', asToken(theirs)).expect(200)
    })
  })
})

/**
 * Reads `value` until it answers something, for the one write this feature
 * makes deliberately without awaiting it.
 */
async function poll<T>(value: () => Promise<T | null>, attempts = 50): Promise<T | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const answer = await value()
    if (answer !== null) return answer
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return null
}
