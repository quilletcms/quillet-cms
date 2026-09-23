import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  promotion,
  putDocument,
  registerAndLogin,
  type PromotionClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** One row of the listing, as a suite reads it back (§3.1 without `entries`). */
type Summary = {
  id: string
  kind: string
  from: string
  to: string
  actor: string
  at: string
  scope: { prefix: string; locales: string[] | null }[] | null
  publish: boolean
  message: string
  counts: {
    created: number
    updated: number
    unchanged: number
    deleted: number
    notFound: number
    published: number
  }
}

/** `prod` and `staging`, and the owner's trail client for each of them. */
type Seeded = {
  cookie: string[]
  slug: string
  /** The owner's promotion client, addressed at `prod`. */
  prod: PromotionClient
  /** The same owner's, addressed at `staging`. */
  staging: PromotionClient
}

describe('the promotion trail', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  /**
   * A fresh owner per call, as the other promotion suites do it: the promotion
   * budget is per actor (§10), so a suite that promotes several times in a case
   * does not have to count them across cases.
   */
  async function seed(): Promise<Seeded> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    const slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    await putDocument(app, cookie, slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/spring', undefined, {
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)

    return {
      cookie,
      slug,
      prod: promotion(app, cookie, slug, 'prod'),
      staging: promotion(app, cookie, slug, 'staging'),
    }
  }

  it('lists the promotions into this environment, newest first', async () => {
    const fx = await seed()
    const first = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }], message: 'first' })
      .expect(200)
    const second = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/spring' }], message: 'second' })
      .expect(200)
    // Back the other way, so the target is `staging`: it must not appear in
    // `prod`'s trail, which is what makes the listing "into this environment"
    // rather than "of this project".
    const back = await fx.staging
      .promote({ from: 'prod', entries: [{ key: 'landing/hero' }], message: 'back' })
      .expect(200)

    const listed = await fx.prod.list().expect(200)
    const items = listed.body.items as Summary[]
    expect(items.map((item) => item.message)).toEqual(['second', 'first'])
    expect(items.map((item) => item.id)).toEqual([second.body.promotion, first.body.promotion])
    expect(items.map((item) => item.id)).not.toContain(back.body.promotion)
    expect(listed.body.nextCursor).toBeNull()

    // Every record of the pair, as §3.1 describes it and §7 renders it.
    expect(items[0]).toEqual({
      id: second.body.promotion,
      kind: 'promote',
      from: 'staging',
      to: 'prod',
      actor: expect.stringMatching(/^user:[0-9a-f]{24}$/),
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      scope: null,
      publish: false,
      message: 'second',
      counts: { created: 1, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
    })

    // And `staging`'s own trail holds the one that went the other way.
    const other = await fx.staging.list().expect(200)
    expect((other.body.items as Summary[]).map((item) => item.id)).toEqual([back.body.promotion])
  })

  it('answers summaries without entries, and the one record with them', async () => {
    const fx = await seed()
    const applied = await fx.prod
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/', locales: ['en-US'] }],
        publish: true,
        message: 'Release',
        // Request order, and deliberately not alphabetical: `entries` records
        // what was asked for, in the order it was asked for.
        entries: [{ key: 'landing/spring' }, { key: 'landing/hero' }],
      })
      .expect(200)

    const listed = await fx.prod.list().expect(200)
    const row = listed.body.items[0] as Summary & { entries?: unknown }
    // Not `toBeUndefined()`: the key must not be on the wire at all, because a
    // summary that carried `entries: undefined` would serialise it as absent
    // and still have cost the read.
    expect('entries' in row).toBe(false)
    expect(row.counts).toEqual({
      created: 2,
      updated: 0,
      unchanged: 0,
      deleted: 0,
      notFound: 0,
      published: 2,
    })
    expect(row.scope).toEqual([{ prefix: 'landing/', locales: ['en-US'] }])
    expect(row.publish).toBe(true)
    expect(row.message).toBe('Release')

    const one = await fx.prod.one(applied.body.promotion).expect(200)
    const { entries, ...summary } = one.body as Summary & { entries: unknown[] }
    expect(entries).toEqual([
      { key: 'landing/spring', locale: 'en-US', status: 'created', version: 1, published: true },
      { key: 'landing/hero', locale: 'en-US', status: 'created', version: 1, published: true },
    ])
    // The detail is the summary plus `entries` and nothing else — the same id,
    // counts and message, so a client can hold one type for both.
    expect(summary).toEqual(row)
  })

  it('pages by keyset', async () => {
    const fx = await seed()
    const first = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    const second = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/spring' }] })
      .expect(200)

    const page = await fx.prod.list({ limit: 1 }).expect(200)
    expect((page.body.items as Summary[]).map((item) => item.id)).toEqual([second.body.promotion])
    expect(page.body.nextCursor).toBe(second.body.promotion)

    const next = await fx.prod.list({ limit: 1, cursor: page.body.nextCursor }).expect(200)
    expect((next.body.items as Summary[]).map((item) => item.id)).toEqual([first.body.promotion])
    // The walk is over: a cursor here would send a client round again for a
    // page it has already had.
    expect(next.body.nextCursor).toBeNull()

    // A cursor this API did not issue is the compare's own sentence — the two
    // are the same mistake — under this route's own heading, because nobody
    // listing a trail was comparing anything.
    const refused = await fx.prod.list({ cursor: 'not-an-object-id' }).expect(422)
    expect(refused.body).toEqual({
      error: 'validation_failed',
      message: 'Could not list the promotions.',
      fields: { cursor: 'Start again from the first page.' },
    })
    // And every other refusal of the listing carries the same heading, so the
    // route never answers with two.
    const overLimit = await fx.prod.list({ limit: 999 }).expect(422)
    expect(overLimit.body).toEqual({
      error: 'validation_failed',
      message: 'Could not list the promotions.',
      fields: { limit: 'Ask for between 1 and 50 records.' },
    })
  })

  it('refuses a record that belongs to another environment', async () => {
    const fx = await seed()
    await fx.prod.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)
    const back = await fx.staging
      .promote({ from: 'prod', entries: [{ key: 'landing/hero' }] })
      .expect(200)

    const refused = await fx.prod.one(back.body.promotion).expect(404)
    expect(refused.body).toEqual({ error: 'not_found', message: 'No such promotion.' })
    // Which is also what a record of another project is told, since a record
    // is filtered on the environment it promoted into and an environment
    // belongs to exactly one project.
    const other = await seed()
    const elsewhere = await other.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    await fx.prod.one(elsewhere.body.promotion).expect(404)
    // And an id that is not an id at all is the same 404, not a 500.
    await fx.prod.one('not-an-object-id').expect(404)
  })

  it('still answers when the source environment has been deleted', async () => {
    const fx = await seed()
    const applied = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)

    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${fx.slug}/environments/staging`)
      .set('Cookie', fx.cookie)
      .expect(200)

    const listed = await fx.prod.list().expect(200)
    expect((listed.body.items as Summary[]).map((item) => item.id)).toEqual([
      applied.body.promotion,
    ])
    // `fromKey` is a string and the route renders it without a lookup (R11),
    // so the record still says where it came from after the environment it
    // came from is gone.
    const one = await fx.prod.one(applied.body.promotion).expect(200)
    expect(one.body.from).toBe('staging')
    expect(one.body.to).toBe('prod')
  })

  it('counts the records it removed with the environment', async () => {
    const fx = await seed()
    await fx.prod.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)
    // Two **into** staging and one out of it: the delete takes the two.
    await fx.staging.promote({ from: 'prod', entries: [{ key: 'landing/hero' }] }).expect(200)
    await fx.staging.promote({ from: 'prod', entries: [{ key: 'landing/hero' }] }).expect(200)
    expect((await fx.staging.list().expect(200)).body.items).toHaveLength(2)

    const deleted = await request(app.getHttpServer())
      .delete(`/api/v1/projects/${fx.slug}/environments/staging`)
      .set('Cookie', fx.cookie)
      .expect(200)
    expect(deleted.body.deleted.promotions).toBe(2)
    // The one out of it is what survives, and `prod`'s trail still holds it.
    expect((await fx.prod.list().expect(200)).body.items).toHaveLength(1)
  })

  it('lets a viewer read the trail and refuses an environment-bound key', async () => {
    const fx = await seed()
    const applied = await fx.prod
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)

    const viewer = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${fx.slug}/members`)
      .set('Cookie', fx.cookie)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201)

    const reader = promotion(app, viewer.cookie, fx.slug, 'prod')
    await reader.list().expect(200)
    await reader.one(applied.body.promotion).expect(200)

    // A key bound to `staging` is refused on `prod` before the route is
    // reached, exactly as it is on compare and promote.
    const { keyId, secret } = await createKey(app, fx.cookie, fx.slug, {
      scopes: ['content:read'],
      env: 'staging',
    })
    const bound = promotion(app, basicAuth(keyId, secret), fx.slug, 'prod')
    await bound.list().expect(403)
    await bound.one(applied.body.promotion).expect(403)
  })
})
