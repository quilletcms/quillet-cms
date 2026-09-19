import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { SecretHasher } from '../src/common/secret-hasher'
import { KeysService } from '../src/keys/keys.service'
import { createKey, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * What an unauthenticated caller costs before anything says no.
 *
 * Every key attempt used to reach Argon2 — a *deliberately* expensive hash,
 * and one a nonexistent key paid too, through the decoy that keeps a miss and a
 * wrong secret indistinguishable. The delivery budget could not help: it counts
 * per key, so it has to run *after* the guard that resolves one, and a caller
 * presenting rubbish never reached it at all. So a stranger could spend the
 * process's CPU on password hashing for as long as they cared to, on a public
 * URL, without ever holding a credential.
 */
const PREAUTH_LIMIT = 5

describe('delivery pre-authentication', () => {
  let ctx: TestApp
  let app: INestApplication
  let path: string
  const http = () => request(app.getHttpServer())
  const basic = (keyId: string, secret: string) =>
    'Basic ' + Buffer.from(`${keyId}:${secret}`).toString('base64')

  beforeAll(async () => {
    ctx = await withTestApp({ env: { DELIVERY_PREAUTH_RATE_LIMIT: String(PREAUTH_LIMIT) } })
    app = ctx.app
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: 'en-US' })
    await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    path = `/d/v1/${project.slug}/prod/content/landing/hero`
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('stops spending Argon2 on an address once its budget is gone', async () => {
    const verify = jest.spyOn(ctx.app.get(KeysService), 'verify')

    const statuses: number[] = []
    for (let i = 0; i < PREAUTH_LIMIT + 3; i++) {
      const res = await http().get(path).set('Authorization', basic('qk_nope', 'qs_wrong'))
      statuses.push(res.status)
    }

    // The allowance is spent on 401s, and everything past it is refused before
    // the guard that would hash anything.
    expect(statuses.slice(0, PREAUTH_LIMIT)).toEqual(Array(PREAUTH_LIMIT).fill(401))
    expect(statuses.slice(PREAUTH_LIMIT)).toEqual([429, 429, 429])
    // The point of the budget: the refusals past it cost no verification.
    expect(verify).toHaveBeenCalledTimes(PREAUTH_LIMIT)
    verify.mockRestore()
  })
})

/**
 * The other half of R2: a burst that stays inside the budget must still not be
 * able to put an unbounded number of Argon2 hashes in flight at once.
 */
describe('key verification concurrency', () => {
  let ctx: TestApp

  beforeAll(async () => {
    ctx = await withTestApp({ env: { KEY_VERIFY_CONCURRENCY: '2' } })
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('never runs more verifications at once than it is allowed', async () => {
    const keys = ctx.app.get(KeysService)
    // The gate itself, the way `variants.spec` reads the transform queue's
    // slots: what matters is the number in flight, and that is its own state.
    // It lives in `SecretHasher`, which is the one place every credential —
    // an API key or a personal access token — is hashed and counted.
    const gate = (
      ctx.app.get(SecretHasher) as unknown as { hashing: { active: number; waiting: number } }
    ).hashing

    let peak = 0
    let queued = 0
    // Sampled rather than asserted at one instant: `verify` reaches Mongo before
    // it reaches the gate, so nothing is in flight yet on the turn the calls are
    // made. `finally`, so a failed expectation cannot leave the timer behind and
    // hang the worker.
    const watch = setInterval(() => {
      peak = Math.max(peak, gate.active)
      queued = Math.max(queued, gate.waiting)
    }, 1)

    let results: unknown[]
    try {
      results = await Promise.all(
        Array.from({ length: 12 }, () => keys.verify('qk_missing', 'qs_wrong')),
      )
    } finally {
      clearInterval(watch)
    }

    expect(results).toEqual(Array(12).fill(null))
    // Twelve arriving against two slots: some ran, none ran beside more than
    // one other, and the rest had to wait.
    expect(peak).toBeGreaterThan(0)
    expect(peak).toBeLessThanOrEqual(2)
    expect(queued).toBeGreaterThan(0)
    expect(gate.active).toBe(0)
  })
})

/**
 * `lastUsedAt` is telemetry, and it was written on every single authenticated
 * read — one database write per delivery request, on the hot path of the
 * busiest surface there is.
 */
describe('recording when a key was last used', () => {
  let ctx: TestApp
  let app: INestApplication

  beforeAll(async () => {
    ctx = await withTestApp()
    app = ctx.app
  })
  afterAll(async () => {
    await ctx?.close()
  })

  it('writes once for a burst rather than once per request', async () => {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: 'en-US' })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    const keys = app.get(KeysService)
    const writes = jest.spyOn(
      (keys as unknown as { keys: { updateOne: (...args: unknown[]) => unknown } }).keys,
      'updateOne',
    )

    for (let i = 0; i < 6; i++) await keys.verify(key.keyId, key.secret)

    // The first read has something to record; the five behind it are inside the
    // same resolution and have nothing to add.
    expect(writes).toHaveBeenCalledTimes(1)
    writes.mockRestore()
  })
})
