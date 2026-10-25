import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { aboutViewSchema } from '../src/about/views.schema'
import { apiVersion } from '../src/openapi/workspace'
import { basicAuth, createKey, createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('GET /api/v1/about', () => {
  let harness: TestApp | undefined
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })

  afterAll(async () => {
    await harness?.close()
  })

  const http = () => request(app.getHttpServer())

  it('is not public', async () => {
    await http().get('/api/v1/about').expect(401)
  })

  it('tells a signed-in person the package version, and no revision for a checkout', async () => {
    const { cookie } = await registerAndLogin(app)
    const res = await http().get('/api/v1/about').set('Cookie', cookie).expect(200)
    expect(aboutViewSchema.parse(res.body)).toEqual({ version: apiVersion(), revision: null })
    // The version the contract is published under, so the two cannot drift.
    expect(res.body.version).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('answers a cli key and refuses a delivery key, as the management API does', async () => {
    const owner = await registerAndLogin(app)
    const project = await createProject(app, owner.cookie)
    const cli = await createKey(app, owner.cookie, project.slug, { kind: 'cli' })
    const delivery = await createKey(app, owner.cookie, project.slug, {
      kind: 'delivery',
      env: 'prod',
    })
    await http()
      .get('/api/v1/about')
      .set('Authorization', basicAuth(cli.keyId, cli.secret))
      .expect(200)
    await http()
      .get('/api/v1/about')
      .set('Authorization', basicAuth(delivery.keyId, delivery.secret))
      .expect(403)
  })
})

describe('GET /api/v1/about, built from a known commit', () => {
  let harness: TestApp | undefined

  beforeAll(async () => {
    harness = await withTestApp({ env: { BUILD_REVISION: ' 0b5b73fd1c2e ' } })
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('reports the revision the build recorded, trimmed', async () => {
    const app = harness!.app
    const { cookie } = await registerAndLogin(app)
    const res = await request(app.getHttpServer())
      .get('/api/v1/about')
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body).toEqual({ version: apiVersion(), revision: '0b5b73fd1c2e' })
  })
})
