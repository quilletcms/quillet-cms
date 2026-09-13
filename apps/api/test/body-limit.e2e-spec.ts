import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { basicAuth, createKey, createProject, registerAndLogin, sync } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** One document of roughly ten kilobytes, as a real content file would weigh. */
function document(index: number) {
  return {
    key: `docs/page-${index}`,
    locale: 'en-US',
    type: 'md',
    content: 'x'.repeat(10 * 1024),
  }
}

/** A project, and a CLI key allowed to push to its default environment. */
async function pushable(app: INestApplication) {
  const { cookie } = await registerAndLogin(app)
  const project = await createProject(app, cookie)
  const key = await createKey(app, cookie, project.slug, {
    kind: 'cli',
    scopes: ['content:read', 'content:write'],
  })
  return { slug: project.slug, authorization: basicAuth(key.keyId, key.secret) }
}

describe('a body the default limit accommodates', () => {
  let harness: TestApp | undefined
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })

  afterAll(async () => {
    await harness?.close()
  })

  /**
   * Nest's own JSON parser stops at 100kB, which a real `quillet push` of a
   * content repository clears in the first few files. Two megabytes is the
   * shape of the batch that has to work.
   */
  it('accepts a two-megabyte push', async () => {
    const { slug, authorization } = await pushable(app)
    const documents = Array.from({ length: 200 }, (_, index) => document(index))
    const body = { documents }
    expect(JSON.stringify(body).length).toBeGreaterThan(2_000_000)

    const res = await sync(app, authorization, slug, 'prod').bulk(body).expect(200)
    expect(res.body.results).toHaveLength(200)
    // Two hundred documents in one transaction is the slowest test in the repo;
    // it gets headroom of its own rather than raising the ceiling for everyone.
  }, 60_000)
})

describe('a body over the configured limit', () => {
  let harness: TestApp | undefined
  let app: INestApplication
  let slug: string
  let authorization: string

  beforeAll(async () => {
    // Small enough that one document is over it, so the suite proves the
    // configured number is the one in force rather than a hard-coded default.
    harness = await withTestApp({ env: { JSON_BODY_LIMIT: '32kb' } })
    app = harness.app
    ;({ slug, authorization } = await pushable(app))
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('refuses a push with 413 and a payload_too_large envelope', async () => {
    const res = await sync(app, authorization, slug, 'prod')
      .bulk({ documents: [document(0), document(1), document(2), document(3), document(4)] })
      .expect(413)
    expect(res.body).toEqual({ error: 'payload_too_large', message: expect.any(String) })
    expect(res.body.message).toMatch(/large/i)
  })

  it('refuses a single oversized document the same way', async () => {
    const res = await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/prod/documents/docs/big?locale=en-US`)
      .set('Authorization', authorization)
      .send({ type: 'md', content: 'x'.repeat(64 * 1024) })
      .expect(413)
    expect(res.body.error).toBe('payload_too_large')
  })

  it('still accepts a body under the limit', async () => {
    await sync(app, authorization, slug, 'prod')
      .bulk({ documents: [{ key: 'docs/small', locale: 'en-US', type: 'md', content: 'hi' }] })
      .expect(200)
  })

  /**
   * A parse failure is the caller's mistake too, and it arrives from the same
   * parser. It must answer as JSON rather than fall through to Express's HTML
   * error page.
   */
  it('answers malformed JSON with a 400 rather than an HTML page', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/prod/sync/bulk`)
      .set('Authorization', authorization)
      .set('Content-Type', 'application/json')
      .send('{"documents":')
      .expect(400)
    expect(res.headers['content-type']).toMatch(/application\/json/)
  })
})
