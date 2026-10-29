import { createHash } from 'node:crypto'
import request from 'supertest'
import { SecretHasher } from '../src/common/secret-hasher'
import { bearerOf } from '../src/auth/guards/personal-token.guard'
import { INVALID_KEY } from '../src/keys/guards/api-key.guard'
import { basicAuth, registerAndLogin } from './helpers/factory'
import { testKeys, withTestApp } from './setup'

type MintedToken = { id: string; tokenId: string; secret: string }

/**
 * The 60-second cache in front of a personal token's Argon2 comparison
 * (design §6.2): an assistant makes many calls a minute, and each one would
 * otherwise cost a hash. Only the comparison is skipped — the row is read on
 * every request, which is what makes a revocation take effect at once.
 */
describe('the token verification cache', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())
  let cookie: string[]

  const asToken = (minted: { tokenId: string; secret: string }) =>
    basicAuth(minted.tokenId, minted.secret)
  const asBearer = (minted: { tokenId: string; secret: string }) =>
    `Bearer ${bearerOf(minted.tokenId, minted.secret)}`

  async function mint(name: string): Promise<MintedToken> {
    const res = await http().post('/api/v1/auth/tokens').set('Cookie', cookie).send({ name })
    expect(res.status).toBe(201)
    return res.body as MintedToken
  }

  beforeAll(async () => {
    ctx = await withTestApp()
    cookie = (await registerAndLogin(ctx.app)).cookie
  })
  afterAll(async () => {
    await ctx?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('hashes once for a burst of requests with the same credential', async () => {
    const token = await mint('burst')
    const verify = jest.spyOn(ctx.app.get(SecretHasher), 'verify')
    for (let i = 0; i < 5; i++) {
      await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    }
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it('serves a bearer and a Basic header for the same token from one entry', async () => {
    const token = await mint('either spelling')
    const verify = jest.spyOn(ctx.app.get(SecretHasher), 'verify')
    await http().get('/api/v1/auth/me').set('Authorization', asBearer(token)).expect(200)
    await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it('does not cache a wrong secret', async () => {
    const token = await mint('wrong secret')
    const wrong = { tokenId: token.tokenId, secret: 'qs_not-the-secret' }
    const verify = jest.spyOn(ctx.app.get(SecretHasher), 'verify')
    for (let i = 0; i < 2; i++) {
      const res = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', asToken(wrong))
        .expect(401)
      expect(res.body.message).toBe(INVALID_KEY)
    }
    expect(verify).toHaveBeenCalledTimes(2)
    expect(await testKeys(ctx.redis, `tokenverify:${token.tokenId}:*`)).toEqual([])
  })

  it('still spends the decoy on an id nobody minted', async () => {
    const decoy = jest.spyOn(ctx.app.get(SecretHasher), 'verifyDecoy')
    const stranger = { tokenId: 'qt_nothing-was-ever-minted', secret: 'qs_whatever' }
    for (let i = 0; i < 2; i++) {
      await http().get('/api/v1/auth/me').set('Authorization', asBearer(stranger)).expect(401)
    }
    expect(decoy).toHaveBeenCalledTimes(2)
  })

  it('sees a revocation at once despite the cache', async () => {
    const token = await mint('revoked while cached')
    await http().get('/api/v1/auth/me').set('Authorization', asBearer(token)).expect(200)
    expect(await testKeys(ctx.redis, `tokenverify:${token.tokenId}:*`)).toHaveLength(1)

    await http().delete(`/api/v1/auth/tokens/${token.id}`).set('Cookie', cookie).expect(204)

    const refused = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', asBearer(token))
      .expect(401)
    expect(refused.body.message).toBe(INVALID_KEY)
  })

  it('forgets the credential after 60 seconds', async () => {
    const token = await mint('sixty seconds')
    await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    const keys = await testKeys(ctx.redis, `tokenverify:${token.tokenId}:*`)
    expect(keys).toHaveLength(1)
    const ttl = await ctx.redis.ttl(keys[0])
    expect(ttl).toBeGreaterThanOrEqual(50)
    expect(ttl).toBeLessThanOrEqual(60)
  })

  it('keys the entry on a hash of the secret, never the secret itself', async () => {
    const token = await mint('no secret in redis')
    await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    const [key] = await testKeys(ctx.redis, `tokenverify:${token.tokenId}:*`)
    const digest = createHash('sha256').update(token.secret).digest('hex')
    expect(key).toBe(`tokenverify:${token.tokenId}:${digest}`)
    expect(key).not.toContain(token.secret)
    expect(await ctx.redis.get(key)).not.toContain(token.secret)
  })

  it('falls back to the comparison when Redis fails, and still refuses a wrong secret', async () => {
    const token = await mint('redis is down')
    const verify = jest.spyOn(ctx.app.get(SecretHasher), 'verify')
    jest.spyOn(ctx.redis, 'get').mockRejectedValue(new Error('Connection is closed.'))
    jest.spyOn(ctx.redis, 'set').mockRejectedValue(new Error('Connection is closed.'))

    await http().get('/api/v1/auth/me').set('Authorization', asToken(token)).expect(200)
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', asToken({ tokenId: token.tokenId, secret: 'qs_wrong' }))
      .expect(401)
    expect(verify).toHaveBeenCalledTimes(2)
  })
})
