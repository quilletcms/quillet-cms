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

/** One row of the report, as a suite reads it back. */
type Item = {
  key: string
  locale: string
  status: string
  type: string
  targetType: string | null
  title: string | null
  sourceVersion: number | null
  sourceHash: string | null
  targetVersion: number | null
  targetHash: string | null
  metadataDiffers: boolean
  missingRefs: string[]
}

/** A project with two environments, and the owner's client for the target. */
type Pair = {
  cookie: string[]
  slug: string
  /** The report as the owner sees it, addressed at `prod`. */
  client: PromotionClient
}

describe('compare', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** Two environments with the four statuses of §4.3 seeded between them. */
  async function seedPair(): Promise<Pair> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    const slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    // changed: both hold it, different bodies.
    await putDocument(app, cookie, slug, 'prod', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Live' },
      title: 'Hero',
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
      title: 'Hero',
    }).expect(200)
    // added: only staging has it.
    await putDocument(app, cookie, slug, 'staging', 'landing/spring', undefined, {
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
    // unchanged: the same body, written in a different key order.
    await putDocument(app, cookie, slug, 'prod', 'landing/footer', undefined, {
      type: 'json',
      content: { a: 1, b: 2 },
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/footer', undefined, {
      type: 'json',
      content: { b: 2, a: 1 },
    }).expect(200)
    // removed: only prod has it.
    await putDocument(app, cookie, slug, 'prod', 'landing/winter', undefined, {
      type: 'json',
      content: { headline: 'Winter' },
    }).expect(200)

    return { cookie, slug, client: promotion(app, cookie, slug, 'prod') }
  }

  it('answers every status, with both sides’ versions and hashes', async () => {
    const pair = await seedPair()
    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    expect(res.body.from).toBe('staging')
    expect(res.body.to).toBe('prod')
    expect(res.body.summary).toEqual({ added: 1, changed: 1, removed: 1, unchanged: 1 })

    const byKey: Record<string, Item> = Object.fromEntries(
      (res.body.items as Item[]).map((item) => [item.key, item]),
    )
    expect(byKey['landing/hero'].status).toBe('changed')
    expect(byKey['landing/hero'].sourceVersion).toBe(1)
    expect(byKey['landing/hero'].targetVersion).toBe(1)
    expect(byKey['landing/hero'].sourceHash).not.toBe(byKey['landing/hero'].targetHash)
    expect(byKey['landing/spring'].status).toBe('added')
    expect(byKey['landing/spring'].targetVersion).toBeNull()
    expect(byKey['landing/spring'].targetHash).toBeNull()
    expect(byKey['landing/winter'].status).toBe('removed')
    expect(byKey['landing/winter'].sourceVersion).toBeNull()
    // The same body in a different key order: `contentHash` is canonical.
    expect(byKey['landing/footer'].status).toBe('unchanged')
    // Sorted by (key, locale) so the report reads as a tree.
    expect((res.body.items as Item[]).map((item) => item.key)).toEqual([
      'landing/footer',
      'landing/hero',
      'landing/spring',
      'landing/winter',
    ])
  })

  it('reports a metadata-only difference as unchanged, and says so', async () => {
    const pair = await seedPair()
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/footer', undefined, {
      type: 'json',
      content: { a: 1, b: 2 },
      title: 'Footer',
    }).expect(200)

    // A scope entry names a *folder*, so the row is picked out of the folder's
    // report rather than asked for on its own.
    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const footer = (res.body.items as Item[]).find((item) => item.key === 'landing/footer')
    expect(footer?.status).toBe('unchanged')
    expect(footer?.metadataDiffers).toBe(true)
  })

  it('carries the summary on the first page only, and pages by keyset', async () => {
    const pair = await seedPair()
    const first = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }], limit: 2 })
      .expect(200)

    expect(first.body.items).toHaveLength(2)
    expect(first.body.summary).not.toBeNull()
    expect(first.body.nextCursor).toEqual(expect.any(String))

    const second = await pair.client
      .compare({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        limit: 2,
        cursor: first.body.nextCursor,
      })
      .expect(200)

    expect(second.body.items).toHaveLength(2)
    // Paying for the summary once per compare is right; paying for it per page
    // would make draining a report cost the report's size squared.
    expect(second.body.summary).toBeNull()
    expect(second.body.nextCursor).toBeNull()
    expect((second.body.items as Item[]).map((item) => item.key)).toEqual([
      'landing/spring',
      'landing/winter',
    ])
  })

  it('includes folder settings and schema documents, and no assets', async () => {
    const pair = await seedPair()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${pair.slug}/envs/staging/documents/_schemas%2Fhero`)
      .set('Cookie', pair.cookie)
      .send({ type: 'json', content: { type: 'object', properties: {} } })
      .expect(200)
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${pair.slug}/envs/staging/documents/landing%2F_index`)
      .set('Cookie', pair.cookie)
      .send({ type: 'json', content: { title: 'Landing' } })
      .expect(200)

    const res = await pair.client.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)

    const keys = (res.body.items as Item[]).map((item) => item.key)
    // Folder settings move with the folder; a report that hid them would
    // promote a folder without its defaultSchema.
    expect(keys).toContain('landing/_index')
    expect(keys).toContain('_schemas/hero')
    // Assets are project-scoped and have no environment to differ between (R5).
    expect(keys.every((key) => !key.startsWith('assets/'))).toBe(true)
  })

  it('names the references a promotion would leave dangling', async () => {
    const pair = await seedPair()
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'components/hero', undefined, {
      type: 'json',
      content: { headline: 'Shared' },
    }).expect(200)
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next', aside: { $ref: 'components/hero' } },
      title: 'Hero',
    }).expect(200)

    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const hero = (res.body.items as Item[]).find((item) => item.key === 'landing/hero')
    expect(hero?.missingRefs).toEqual(['components/hero'])
  })

  it('leaves a reference the target already holds out of the dangling list', async () => {
    const pair = await seedPair()
    // Live in both environments, and outside the folder being compared: a
    // promotion of the page would find it there (§4.2).
    for (const env of ['prod', 'staging']) {
      await putDocument(app, pair.cookie, pair.slug, env, 'components/hero', undefined, {
        type: 'json',
        content: { headline: 'Shared' },
      }).expect(200)
    }
    await putDocument(app, pair.cookie, pair.slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next', aside: { $ref: 'components/hero' } },
      title: 'Hero',
    }).expect(200)

    const res = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const hero = (res.body.items as Item[]).find((item) => item.key === 'landing/hero')
    expect(hero?.missingRefs).toEqual([])
  })

  it('refuses an unknown source, the target as the source, and a foreign cursor', async () => {
    const pair = await seedPair()

    const unknown = await pair.client.compare({ from: 'nope', scope: [{ prefix: '' }] }).expect(422)
    expect(unknown.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not compare the environments.',
      fields: { from: 'No such environment.' },
    })

    const same = await pair.client.compare({ from: 'prod', scope: [{ prefix: '' }] }).expect(422)
    expect(same.body.fields.from).toBe('Choose a different environment to compare with.')

    const cursor = await pair.client
      .compare({ from: 'staging', scope: [{ prefix: '' }], cursor: 'nonsense!!' })
      .expect(422)
    expect(cursor.body.fields.cursor).toBe('Start again from the first page.')
  })

  it('refuses a key bound to another environment', async () => {
    const pair = await seedPair()
    const { keyId, secret } = await createKey(app, pair.cookie, pair.slug, {
      scopes: ['content:read'],
      env: 'staging',
    })
    await promotion(app, basicAuth(keyId, secret), pair.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(403)
  })

  it('refuses a key bound to the target, which may not read the source', async () => {
    const pair = await seedPair()
    const { keyId, secret } = await createKey(app, pair.cookie, pair.slug, {
      scopes: ['content:read'],
      env: 'prod',
    })
    const refused = await promotion(app, basicAuth(keyId, secret), pair.slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(403)
    expect(refused.body.message).toBe('This key is bound to prod and cannot read staging.')
  })
})
