import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  docs,
  registerAndLogin,
  type TestKey,
  type TestProject,
} from './helpers/factory'
import { withTestApp } from './setup'

describe('environment deletion', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  let cookie: string[]
  let project: TestProject
  let stagingId: string
  let anywhere: TestKey

  beforeAll(async () => {
    ctx = await withTestApp()
    const owner = await registerAndLogin(ctx.app)
    cookie = owner.cookie
    project = await createProject(ctx.app, cookie, { slug: 'envs', name: 'Envs' })

    const created = await http()
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    stagingId = created.body.id

    // Two documents in staging, one of them saved twice, one published; one
    // document in main that must survive.
    const staging = docs(ctx.app, cookie, project.slug, 'staging')
    await staging.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await staging.put('landing/hero', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
    await staging.put('docs/intro', 'en-US', { type: 'md', content: '# Intro' }).expect(200)
    await staging.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
    const main = docs(ctx.app, cookie, project.slug, 'main')
    await main.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)

    await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging site',
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    await createKey(ctx.app, cookie, project.slug, {
      name: 'Staging CI',
      scopes: ['content:read', 'content:write'],
      env: 'staging',
    })
    anywhere = await createKey(ctx.app, cookie, project.slug, {
      name: 'Anywhere',
      scopes: ['content:read'],
    })
  }, 30_000)
  afterAll(async () => {
    await ctx?.close()
  })

  it('reports how many live documents and unrevoked keys an environment holds', async () => {
    const staging = await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Cookie', cookie)
      .expect(200)
    expect(staging.body).toMatchObject({
      id: stagingId,
      key: 'staging',
      name: 'Staging',
      isDefault: false,
      documents: 2,
      keys: 2,
    })
    // The project-wide key belongs to no environment, so main counts none.
    const main = await http()
      .get(`/api/v1/projects/${project.slug}/environments/main`)
      .set('Cookie', cookie)
      .expect(200)
    expect(main.body).toMatchObject({ key: 'main', documents: 1, keys: 0 })

    // A key may read it, like the list; an unknown key is a 404.
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/staging`)
      .set('Authorization', basicAuth(anywhere.keyId, anywhere.secret))
      .expect(200)
    await http()
      .get(`/api/v1/projects/${project.slug}/environments/nope`)
      .set('Cookie', cookie)
      .expect(404)
  })
})
